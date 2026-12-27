// One globally named Durable Object serializes reservations for all apps/PoPs.
// A reservation counts even if later delivery fails, bounding storage writes
// including retries, without risking a concurrent double-spend or refund abuse.
export const DAILY_NETWORK_LIMIT = 6;
export const DAILY_GLOBAL_LIMIT = 100;

export class ScreenshotQuota {
  constructor(ctx) { this.storage = ctx.storage; }
  async fetch(request) {
    if (request.method !== "POST") return new Response(null,{status:405});
    let input;
    try { input = await request.json(); } catch { return new Response(null,{status:400}); }
    if (!/^[a-f0-9]{64}$/.test(input?.key || "") ||
        !Number.isInteger(input?.count) || input.count < 1 || input.count > 3)
      return new Response(null,{status:400});
    const day = new Date().toISOString().slice(0,10);
    if (input.day !== day) return new Response(null,{status:409});
    // One bounded object (at most 100 network entries), replaced each UTC day.
    const result = await this.storage.transaction(async txn => {
      let state = await txn.get("daily");
      if (state?.day > day) throw new Error("Quota clock moved backwards");
      if (!state || state.day !== day) state = {day,total:0,networks:{}};
      const used = state.networks[input.key] || 0;
      const remaining = Math.max(0,Math.min(DAILY_NETWORK_LIMIT-used, DAILY_GLOBAL_LIMIT-state.total));
      if(input.count > remaining) return {allowed:false,remaining};
      state.networks[input.key] = used + input.count;
      state.total += input.count;
      await txn.put("daily",state);
      return {allowed:true,remaining:remaining-input.count};
    });
    return Response.json(result,{status:result.allowed?200:429});
  }
}

// CF-Connecting-IP comes from Cloudflare's edge, not user-controlled SDK fields.
export async function dailyNetworkKey(request, secret, day = new Date().toISOString().slice(0,10)) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),
    {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const hash = new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode("feedback-quota-v1:"+day+":"+ip)));
  return Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
}

export async function reserveScreenshotQuota(env,key,count,day) {
  const stub = env.SCREENSHOT_QUOTA.get(env.SCREENSHOT_QUOTA.idFromName("global-daily-v1"));
  const result = await stub.fetch("https://quota.internal/reserve",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key,count,day})
  });
  if(result.status !== 200 && result.status !== 429) throw new Error("Quota unavailable");
  const value = await result.json();
  if (typeof value.allowed !== "boolean" || !Number.isInteger(value.remaining) ||
      value.remaining < 0 || value.remaining > DAILY_NETWORK_LIMIT ||
      value.allowed !== (result.status === 200)) throw new Error("Invalid quota response");
  return value;
}
