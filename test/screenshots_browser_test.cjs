// Run with Playwright installed and Chromium available. No real service calls.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const { renderHTML } = await import("../src/index.js");
  const browser = await chromium.launch({headless:true, ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}), args:["--no-sandbox"]});
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  const errors = [];
  page.on("pageerror", e=>errors.push(e.message));
  let submissions = [], failNext = false, quotaNext = false;
  await page.route("**/*", async route=>{
    const url=new URL(route.request().url());
    if(url.hostname !== "feedback.test") {
      return route.abort();
    }
    if(url.pathname === "/api/submit") {
      submissions.push(route.request().postDataJSON());
      if(quotaNext) { quotaNext=false; return route.fulfill({status:429,json:{success:false,code:"SCREENSHOT_DAILY_LIMIT",remaining:0,error:"Daily image limit"}}); }
      if(failNext) { failNext=false; return route.fulfill({status:503,json:{success:false,error:"Retry"}}); }
      return route.fulfill({json:{success:true,data:{ticket_id:"test-1",attachment_count:submissions.at(-1).screenshots?.length||0}}});
    }
    return route.fulfill({contentType:"text/html",body:renderHTML({pkg:"test",ver:"1",os:"test",lang:"en",screenshotsEnabled:url.searchParams.get("disabled")!=="1"})});
  });
  page.on("dialog",d=>d.accept());
  await page.goto("https://feedback.test/?embed=1");
  assert(await page.locator("#screenshot-section").evaluate(e=>e.classList.contains("hidden")));
  await page.goto("https://feedback.test/?embed=1&attachments=1&disabled=1");
  assert(await page.locator("#screenshot-section").evaluate(e=>e.classList.contains("hidden")));
  for(const width of [320,375,430,1280]) {
    await page.setViewportSize({width,height:812});
    await page.goto("https://feedback.test/?embed=1&attachments=1&lang=es");
    assert.equal(await page.locator("#screenshot-label").textContent(),"Capturas (opcional)");
    assert(!await page.locator("#screenshot-section").evaluate(e=>e.classList.contains("hidden")));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),"No horizontal overflow at "+width);
    assert(await page.locator("#screenshot-section").isVisible());
  }
  // Generate valid synthetic PNG through browser canvas, no user/device imagery.
  const png=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=300;c.height=200;
    const ctx=c.getContext("2d");ctx.fillStyle="orange";ctx.fillRect(0,0,300,200);
    return c.toDataURL("image/png").split(",")[1];
  }),"base64");
  const file={name:"synthetic.png",mimeType:"image/png",buffer:png};
  const input=page.locator("#screenshot-input");
  await input.setInputFiles([file,file,file,file]);
  await page.waitForFunction(()=>document.querySelector("#screenshot-error").textContent.includes("3"));
  await input.setInputFiles([file,file]);
  await page.waitForFunction(()=>document.querySelectorAll("#screenshot-preview img").length===2);
  await page.locator("#screenshot-preview button").first().click();
  assert.equal(await page.locator("#screenshot-preview img").count(),1);
  await page.locator("#category-group button").first().click();
  await page.locator("#content").fill("Synthetic feedback for preview and upload regression.");
  failNext=true;
  await page.locator("#btn-submit").click();
  await page.waitForFunction(()=>!document.querySelector("#btn-submit").disabled);
  assert.equal(await page.locator("#screenshot-preview img").count(),1);
  await page.locator("#btn-submit").click();
  await page.waitForFunction(()=>!document.querySelector("#success-card").classList.contains("hidden"));
  assert.equal(submissions.length,2);
  for (const data of submissions) {
    assert.equal(data.screenshots.length,1);
    const jpeg=Buffer.from(data.screenshots[0],"base64");
    assert.equal(jpeg[0],255);assert.equal(jpeg[1],216);
    assert(jpeg.length <= 1024*1024);
  }
  assert.equal(await page.locator("#screenshot-preview img").count(),0);
  await page.evaluate(()=>localStorage.clear());
  await page.goto("https://feedback.test/?embed=1&attachments=1");
  await input.setInputFiles([file]);
  await page.waitForFunction(()=>document.querySelectorAll("#screenshot-preview img").length===1);
  await page.locator("#category-group button").first().click();
  await page.locator("#content").fill("Synthetic quota test text.");
  quotaNext=true;
  await page.locator("#btn-submit").click();
  await page.waitForFunction(()=>document.querySelector("#screenshot-input").disabled);
  assert.equal(await page.locator("#screenshot-preview img").count(),1);
  await page.locator("#screenshot-preview button").first().click();
  await page.locator("#btn-submit").click();
  await page.waitForFunction(()=>!document.querySelector("#success-card").classList.contains("hidden"));
  assert.equal(submissions.at(-1).screenshots?.length || 0,0);
  assert.deepEqual(errors,[]);
  await browser.close();
  console.log("Browser screenshot select/compress/preview/remove/oversize-count/failure retry/success/daily-limit text fallback + 4 viewports passed.");
})().catch(err=>{console.error(err);process.exit(1)});
