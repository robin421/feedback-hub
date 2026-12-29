// Actual local Workers runtime, SQLite quota and screenshot DOs. All external fetches
// denied except a synthetic GitHub response; no cloud resources or real tickets.
import assert from "node:assert/strict";
import {Miniflare} from "miniflare";
import {MockAgent} from "undici";
const agent=new MockAgent();
agent.disableNetConnect();
agent.get("https://api.github.com").intercept({
  path:"/repos/test-owner/test-inbox/issues",method:"POST"
}).reply(201,{number:1,html_url:"https://github.com/test-owner/test-inbox/issues/1"}).persist();
const password="local-only-viewer-password-32-characters";
const mf=new Miniflare({
  modules:true,modulesRules:[{type:"ESModule",include:["**/*.js","**/*.mjs"]}],scriptPath:"test/local_worker_fixture.mjs",modulesRoot:process.cwd(),
  compatibilityDate:"2024-04-01",compatibilityFlags:["nodejs_compat"],fetchMock:agent,
  bindings:{ENABLE_SCREENSHOTS:"true",GITHUB_TOKEN:"synthetic-local-token",
    GITHUB_DEFAULT_REPO:"test-owner/test-inbox",SCREENSHOT_VIEW_PASSWORD:password,
    SCREENSHOT_QUOTA_SECRET:"local-only-quota-secret-32-characters"},
  durableObjects:{SCREENSHOT_QUOTA:{className:"ScreenshotQuota",useSQLite:true},SCREENSHOT_STORE:{className:"ScreenshotStore",useSQLite:true}}
});
const jpeg=Buffer.from([255,216,255,224,0,2,255,217]).toString("base64");
const submit=(ip,count=3)=>mf.dispatchFetch("https://feedback.test/api/submit",{
  method:"POST",headers:{"Content-Type":"application/json","CF-Connecting-IP":ip},
  body:JSON.stringify({pkg:"synthetic-local",category:"Bug",content:"Synthetic local test",...(count?{screenshots:Array(count).fill(jpeg)}:{})})
});
try{
  const concurrent=await Promise.all(Array.from({length:4},()=>submit("192.0.2.1")));
  assert.equal(concurrent.filter(r=>r.status===200).length,2);
  assert.equal(concurrent.filter(r=>r.status===429).length,2);
  const denied=await submit("192.0.2.1",1);
  assert.equal((await denied.json()).remaining,0);
  const keys=async()=> (await mf.dispatchFetch("https://feedback.test/__test/keys")).json();
  assert.equal((await keys()).length,6);
  assert.equal((await submit("192.0.2.1",0)).status,200);
  const first="https://feedback.test/private-attachment/"+(await keys())[0];
  assert.equal((await mf.dispatchFetch(first)).status,401);
  const download=await mf.dispatchFetch(first,{headers:{Authorization:"Basic "+Buffer.from("feedback-admin:"+password).toString("base64")}});
  assert.equal(download.status,200);
  assert.equal(Buffer.from(await download.arrayBuffer()).toString("base64"),jpeg);
  // 31 other networks * 3 images = 93 -> 99 total; then a single remaining image.
  const others=await Promise.all(Array.from({length:31},(_,i)=>submit("198.51.100."+(i+1))));
  assert(others.every(r=>r.status===200));
  assert.equal((await submit("203.0.113.1",1)).status,200);
  assert.equal((await submit("203.0.113.2",1)).status,429);
  assert.equal((await keys()).length,100);
  const ns=await mf.getDurableObjectNamespace("SCREENSHOT_STORE");
  const day=new Date().toISOString().slice(0,10);
  const stub=ns.get(ns.idFromName("images:"+day));
  const over=await stub.fetch("https://screenshots.internal/screenshots/"+day+"/00000000-0000-0000-0000-000000000000.jpg",{method:"PUT",body:Buffer.from(jpeg,"base64")});
  assert.equal(over.status,429,"storage independently enforces 100/day");
  const expired="2000-01-01";
  assert.equal((await ns.get(ns.idFromName("images:"+expired)).fetch("https://screenshots.internal/screenshots/"+expired+"/00000000-0000-0000-0000-000000000000.jpg")).status,404);
  assert.equal((await submit("203.0.113.2",0)).status,200);
  console.log("Real local Worker + SQLite quota and screenshot Durable Objects: concurrent network limit, hard 100/day global cap, authenticated download and text fallback passed.");
} finally {
  await mf.dispose();
  await agent.close();
}
