import { Buffer } from "node:buffer";
import { dailyNetworkKey, reserveScreenshotQuota } from "./screenshot-quota.js";
import {MAX_SCREENSHOT_BYTES, SCREENSHOT_KEY, screenshotStoreRequest} from "./screenshot-store.js";
// Optional screenshot pipeline. Never send screenshot bytes or viewer credentials
// to Gemini, GitHub, Sheets, telemetry, or the public feedback list.
export const MAX_SCREENSHOTS = 3;
export {MAX_SCREENSHOT_BYTES};
const MAX_REQUEST_BYTES = 3 * 1024 * 1024;

function adminConfigured(env) {
  return typeof env?.SCREENSHOT_VIEW_PASSWORD === "string" && env.SCREENSHOT_VIEW_PASSWORD.length >= 32;
}

// Optional short-window limiter; the daily quota is enforced without it.
async function withinRateLimit(env, key) {
  return !env.SCREENSHOT_RATE_LIMIT || (await env.SCREENSHOT_RATE_LIMIT.limit({ key })).success;
}

export function attachmentsEnabled(env) {
  return !!(env?.ENABLE_SCREENSHOTS === "true" && env?.SCREENSHOT_STORE && env?.SCREENSHOT_QUOTA &&
    typeof env.SCREENSHOT_QUOTA_SECRET === "string" && env.SCREENSHOT_QUOTA_SECRET.length >= 32 &&
    adminConfigured(env) &&
    env?.GITHUB_TOKEN && !env.GITHUB_TOKEN.includes("your_token_here"));
}

export class AttachmentError extends Error {
  constructor(message, status = 400, code, remaining) { super(message); this.status = status; this.code = code; this.remaining = remaining; }
}

export async function readFeedbackJSON(request) {
  if (Number(request.headers.get("content-length") || 0) > MAX_REQUEST_BYTES)
    throw new AttachmentError("Feedback is too large.", 413, "PAYLOAD_TOO_LARGE");
  if (!request.body) throw new AttachmentError("Invalid JSON body");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new AttachmentError("Feedback is too large.", 413, "PAYLOAD_TOO_LARGE");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const result = JSON.parse(text);
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
    return result;
  } catch (e) {
    if (e instanceof AttachmentError) throw e;
    throw new AttachmentError("Invalid JSON body");
  } finally { reader.releaseLock(); }
}

function decodeJpeg(value) {
  if (typeof value !== "string" || !value.length ||
      value.length > Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4 ||
      value.length % 4)
    throw new AttachmentError("Invalid or oversized screenshot.", 400, "SCREENSHOT_INVALID");
  // Native decoding: Workers Free allows about 10 ms CPU per request, and a JS
  // loop over 3 full-size images needs more. Buffer skips invalid characters,
  // so a length mismatch means the input was not clean base64.
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array(Buffer.from(value, "base64"));
  if (bytes.length !== value.length / 4 * 3 - padding) throw new AttachmentError("Invalid screenshot.", 400, "SCREENSHOT_INVALID");
  // Apps send screenshots as JPEG. Treat bytes as untrusted
  // and serve only as an authenticated download, never as inline HTML.
  if (bytes.length < 4 || bytes.length > MAX_SCREENSHOT_BYTES ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
      bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9)
    throw new AttachmentError("Only compressed JPEG screenshots are accepted.", 400, "SCREENSHOT_INVALID");
  return bytes;
}

export async function validateScreenshots(payload, request, env) {
  if (payload === undefined || (Array.isArray(payload) && payload.length === 0)) return {images:[],remaining:null,day:null};
  if (!Array.isArray(payload) || payload.length > MAX_SCREENSHOTS)
    throw new AttachmentError("Attach at most 3 screenshots.", 400, "SCREENSHOT_INVALID");
  if (!attachmentsEnabled(env)) throw new AttachmentError("Screenshot uploads are unavailable; you can still send text feedback.", 503, "SCREENSHOT_UNAVAILABLE");
  // The short-window limiter is per location; the Durable Object is global.
  const day = new Date().toISOString().slice(0,10);
  const key = await dailyNetworkKey(request,env.SCREENSHOT_QUOTA_SECRET,day);
  if (!await withinRateLimit(env, "upload:" + key) || !await withinRateLimit(env, "upload-total"))
    throw new AttachmentError("Image upload limit reached. Retry later or remove screenshots.", 429, "SCREENSHOT_RATE_LIMIT");
  const images = payload.map(decodeJpeg);
  let quota;
  try { quota = await reserveScreenshotQuota(env,key,images.length,day); }
  catch { throw new AttachmentError("Image quota unavailable. You can still submit text feedback.",503,"SCREENSHOT_UNAVAILABLE"); }
  if (!quota.allowed) throw new AttachmentError("Daily image limit reached. Remove images to submit text feedback, or try tomorrow (UTC).",429,"SCREENSHOT_DAILY_LIMIT",quota.remaining);
  return {images,remaining:quota.remaining,day};
}

export async function saveScreenshots(images, env, day) {
  const keys = [];
  try {
    for (const bytes of images) {
      const key = "screenshots/" + day + "/" + crypto.randomUUID() + ".jpg";
      keys.push(key);
      const res=await screenshotStoreRequest(env,key,"PUT",bytes);
      if(res.status!==201) throw new Error("Private screenshot store rejected write");
    }
    return keys;
  } catch {
    await discardScreenshots(keys, env);
    throw new AttachmentError("Could not save screenshots. Please retry or remove them.", 503, "SCREENSHOT_UNAVAILABLE");
  }
}

export async function discardScreenshots(keys, env) {
  if (!keys.length) return;
  await Promise.allSettled(keys.map(key => screenshotStoreRequest(env,key,"DELETE")));
}

async function sameSecret(supplied, expected) {
  const encoder = new TextEncoder();
  const [a,b] = await Promise.all([supplied, expected].map(async v =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(v)))));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Existing production secret for scripts calling /api/tickets.
export async function hasAdminToken(request, env) {
  const header = request.headers.get("Authorization");
  return !!env?.ADMIN_TOKEN && !!header?.startsWith("Bearer ") && sameSecret(header.slice(7), env.ADMIN_TOKEN);
}

async function matchesPassword(header, env) {
  if (!header?.startsWith("Basic ") || !adminConfigured(env)) return false;
  let supplied;
  try {
    const credentials = atob(header.slice(6));
    if (!credentials.startsWith("feedback-admin:")) return false;
    supplied = credentials.slice("feedback-admin:".length);
  } catch { return false; }
  return sameSecret(supplied, env.SCREENSHOT_VIEW_PASSWORD);
}

// Tickets contain user emails: the list and dashboard are for the owner only.
// Returns the refusal, or null when the owner is signed in. Without a
// configured password nobody gets in.
export async function requireAdmin(request, env) {
  if (await matchesPassword(request.headers.get("Authorization"), env)) return null;
  return new Response("Sign in to view tickets", { status: 401, headers: {
    "Cache-Control": "private, no-store", "WWW-Authenticate": 'Basic realm="Feedback Hub", charset="UTF-8"'
  }});
}

export async function serveScreenshot(request, env, key) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox", "Referrer-Policy": "no-referrer" };
  if (!attachmentsEnabled(env) || !SCREENSHOT_KEY.test(key))
    return new Response("Not found", { status: 404, headers });
  const keyHash = await dailyNetworkKey(request,env.SCREENSHOT_QUOTA_SECRET);
  if (!await withinRateLimit(env, "read:" + keyHash)) return new Response("Too many requests", { status: 429, headers });
  if (!await matchesPassword(request.headers.get("Authorization"), env))
    return new Response("Sign in to view the private attachment", { status: 401, headers: {
      ...headers, "WWW-Authenticate": 'Basic realm="Feedback screenshot", charset="UTF-8"'
    }});
  const object = await screenshotStoreRequest(env,key,request.method);
  if (!object.ok) return new Response("Not found or expired", { status: object.status===404?404:503, headers });
  return new Response(request.method === "HEAD" ? null : object.body, { headers: {
    ...headers, "Content-Type": "image/jpeg", "Content-Disposition": 'attachment; filename="feedback-screenshot.jpg"'
  }});
}
