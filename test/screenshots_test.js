import assert from "node:assert/strict";
import worker from "../src/index.js";
import { renderHTML } from "../src/index.js";
import {makeMockQuota} from "./quota_helpers.js";
const base = "https://feedback.example.com";
const stored = new Map();
const token = "local-test-token";
const password = "local-only-test-password-32-characters";
let rateAllowed = true, issueStatus = 201, issueBodies = [], geminiCalls = [];
const env = {
  ENABLE_SCREENSHOTS: "true",
  GITHUB_TOKEN: token,
  GITHUB_DEFAULT_REPO: "test-owner/test-repo",
  SCREENSHOT_VIEW_PASSWORD: password,
  SCREENSHOT_QUOTA_SECRET: "synthetic-quota-secret-for-testing-only",
  SCREENSHOT_QUOTA: makeMockQuota(),
  SCREENSHOT_RATE_LIMIT: { limit: async () => ({ success: rateAllowed }) },
  SCREENSHOT_STORE:{
    idFromName:name=>name,
    get:()=>({fetch:async(url,opts)=>{
      const key=new URL(url).pathname.slice(1);
      if(opts.method==="PUT"){stored.set(key,opts.body);return new Response(null,{status:201});}
      if(opts.method==="DELETE"){stored.delete(key);return new Response(null,{status:204});}
      return stored.has(key)?new Response(opts.method==="HEAD"?null:stored.get(key)):new Response(null,{status:404});
    }})
  }
};
// Synthetic JPEG marker fixture; the browser test uses a real encoded image.
const jpeg = Buffer.from([255,216,255,224,0,2,255,217]).toString("base64");
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith("https://api.github.com/")) {
    issueBodies.push(JSON.parse(opts.body));
    return new Response(JSON.stringify({number: 123, html_url:"https://github.com/test-owner/test-repo/issues/123"}), {status:issueStatus});
  }
  geminiCalls.push(String(url)); throw Error("Unexpected external call");
};
const submit = async (extra={}, useEnv=env) => worker.fetch(new Request(base+"/api/submit", {
  method:"POST", headers:{"Content-Type":"application/json","CF-Connecting-IP":"192.0.2.1"},
  body:JSON.stringify({category:"Bug", content:"Test screenshot feedback", pkg:"test", ...extra})
}), useEnv);
try {
  let r = await submit({}, {});
  assert.equal(r.status,503,"a ticket that cannot be stored must not look successful");
  assert.equal((await r.json()).code,"TICKET_NOT_DELIVERED");
  r = await submit({}, {GITHUB_TOKEN:token});
  assert.equal(r.status,200);
  assert.equal((await r.json()).data.attachment_count,0);
  assert.equal(stored.size,0);
  const form = await (await worker.fetch(new Request(base+"/?embed=1"), env)).text();
  assert(!/screenshot/i.test(form),"legacy form stays text-only; apps build their own UI");
  r = await submit({screenshots:[jpeg]}, {});
  assert.equal(r.status,503);
  assert.equal((await r.json()).code,"SCREENSHOT_UNAVAILABLE");
  for(const screenshots of [[jpeg,jpeg,jpeg,jpeg],["%%%%"],[jpeg.slice(0,4)+"%%%%"+jpeg.slice(4)],["YWJj"],["A".repeat(1400000)],{}]) {
    r = await submit({screenshots});
    assert.equal(r.status,400);
    assert.equal((await r.json()).code,"SCREENSHOT_INVALID");
    assert.equal(stored.size,0);
  }
  r = await submit({screenshots:[jpeg],website_url:"bot"});
  assert.equal(r.status,200);
  assert.equal(stored.size,0);
  rateAllowed=false;
  r = await submit({screenshots:[jpeg]});
  assert.equal(r.status,429);
  rateAllowed=true;
  issueStatus=500;
  r=await submit({screenshots:[jpeg]});
  assert.equal(r.status,503);
  assert.equal(stored.size,0);
  issueStatus=201;
  r=await submit({screenshots:[jpeg,jpeg]});
  assert.equal(r.status,200);
  assert.equal((await r.json()).data.attachment_count,2);
  assert.equal(stored.size,2);
  const issue=issueBodies.at(-1);
  assert(!JSON.stringify(issue).includes(jpeg));
  assert(!JSON.stringify(issue).includes(password));
  assert.match(issue.body,/https:\/\/feedback\.example\.com\/private-attachment\/screenshots\//);
  const path=base+"/private-attachment/"+[...stored.keys()][0];
  const get=async (auth) => worker.fetch(new Request(path,{headers:auth?{Authorization:auth}:{}}),env);
  assert.equal((await get()).status,401);
  assert.equal((await get("Basic "+btoa("feedback-admin:wrong"))).status,401);
  r=await get("Basic "+btoa("feedback-admin:"+password));
  assert.equal(r.status,200);
  assert.equal(r.headers.get("cache-control"),"private, no-store");
  assert.match(r.headers.get("content-disposition"),/^attachment/);
  assert.equal(Buffer.from(await r.arrayBuffer()).toString("base64"),jpeg);
  for (const path of ["/api/tickets","/sheet","/admin"]) {
    const open=(auth,e=env)=>worker.fetch(new Request(base+path,{headers:auth?{Authorization:auth}:{}}),e);
    const good="Basic "+btoa("feedback-admin:"+password);
    assert.equal((await open()).status,401,path);
    assert.equal((await open("Basic "+btoa("feedback-admin:wrong"))).status,401,path);
    assert.equal((await open(good,{})).status,401,path+" stays closed without a configured password");
    assert.equal((await open(good)).status,200,path);
  }
  r=await worker.fetch(new Request(base+"/api/tickets",{headers:{Authorization:"Basic "+btoa("feedback-admin:"+password)}}),env);
  const text=await r.text();
  assert(!text.includes(jpeg) && !text.includes(password));
  r=await submit({screenshots:[jpeg,jpeg,jpeg]});
  assert.equal(r.status,200);
  assert.equal((await r.json()).data.screenshot_remaining,0);
  const before=stored.size;
  r=await submit({screenshots:[jpeg]});
  assert.equal(r.status,429);
  assert.equal((await r.json()).code,"SCREENSHOT_DAILY_LIMIT");
  assert.equal(stored.size,before);
  r=await submit({});
  assert.equal(r.status,200,"text still works after daily quota");
  r=await submit({screenshots:[jpeg]},{...env,SCREENSHOT_QUOTA:{idFromName:()=>1,get:()=>({fetch:async()=>{throw Error("synthetic unavailable")}})}});
  assert.equal(r.status,503);
  assert.equal(stored.size,before,"quota failure must not write storage");
  r=await worker.fetch(new Request(base+"/api/submit",{method:"POST",headers:{"CF-Connecting-IP":"192.0.2.99"},
    body:JSON.stringify({category:"Bug",content:"No short-window limiter",screenshots:[jpeg]})}),{...env,SCREENSHOT_RATE_LIMIT:undefined});
  assert.equal(r.status,200,"works without the optional limiter");
  const large=await worker.fetch(new Request(base+"/api/submit",{method:"POST", body:"x".repeat(6*1024*1024)}),env);
  assert.equal(large.status,413);
  assert.equal(geminiCalls.length,0);
  const html=renderHTML({pkg:"test",ver:"1",os:"test",lang:"en"});
  for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) if(m[1].trim()) new Function(m[1]);
  const malicious = renderHTML({pkg:"</script><script>bad()</script>",ver:'"',os:"test",lang:"en",customTitle:"</script><script>bad()</script>"});
  assert(!malicious.includes("<script>bad()</script>"));
  for(const m of malicious.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) if(m[1].trim()) new Function(m[1]);
  console.log("Screenshot API, private downloads, failure cleanup, body cap, rate limits and inline JS checks passed.");
} finally { globalThis.fetch=realFetch; }
