import assert from "node:assert/strict";
import worker, {syncToOnlineSheets, appendRowToTencentSheet} from "../src/index.js";
const originalFetch=globalThis.fetch, calls=[];
globalThis.fetch=async(url,opts)=>{
  calls.push({url:String(url),headers:opts.headers,body:JSON.parse(opts.body)});
  return new Response(JSON.stringify({result:{content:[{text:JSON.stringify({cells:[{row:2}]})}]}}),{status:200});
};
try {
  const ticket={time:"synthetic",pkg:"test",content:"test only"};
  await syncToOnlineSheets(ticket,{});
  await syncToOnlineSheets(ticket,{TENCENT_DOCS_FILE_ID:"test-file"});
  await appendRowToTencentSheet(ticket,{TENCENT_DOCS_TOKEN:"synthetic-token"});
  assert.equal(calls.length,0,"No network with missing configuration");
  const env={
    GOOGLE_SHEET_WEBHOOK_URL:"https://example.invalid/google",
    FEISHU_WEBHOOK_URL:"https://example.invalid/feishu",
    TENCENT_DOCS_TOKEN:"synthetic-token",TENCENT_DOCS_FILE_ID:"test-file",TENCENT_DOCS_SHEET_ID:"test-sheet"
  };
  await syncToOnlineSheets(ticket,env);
  assert.equal(calls.length,4);
  assert.equal(calls.filter(x=>x.url.includes("docs.qq.com")).length,2);
  for(const c of calls.filter(x=>x.url.includes("docs.qq.com"))){
    assert.equal(c.headers.Authorization,"synthetic-token");
    assert.equal(c.body.params.arguments.file_id,"test-file");
    assert.equal(c.body.params.arguments.sheet_id,"test-sheet");
  }
  assert.equal(calls.find(c=>c.body?.params?.name==="sheet.set_range_value").body.params.arguments.values[0].row,3);
  const password="local-only-viewer-password-32-characters";
  const sheet=env=>worker.fetch(new Request("https://feedback.test/sheet",{headers:{Authorization:"Basic "+btoa("feedback-admin:"+password)}}),{SCREENSHOT_VIEW_PASSWORD:password,...env});
  let html=await (await sheet({})).text();
  assert(!html.includes("在 Google Sheets 中打开"));
  html=await (await sheet({GOOGLE_SHEET_VIEW_URL:"javascript:alert(1)"})).text();
  assert(!html.includes("javascript:alert(1)"));
  html=await (await sheet({GOOGLE_SHEET_VIEW_URL:"https://docs.google.com/spreadsheets/d/test"})).text();
  assert(html.includes("https://docs.google.com/spreadsheets/d/test"));
  assert(!html.includes("synthetic-token"));
  console.log("Sheet configuration: fail closed, existing three integration routes, safe link rendering passed (mock destinations only).");
} finally {globalThis.fetch=originalFetch}
