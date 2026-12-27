// Only for Miniflare tests. Never use as production entrypoint.
import worker from "../src/index.js";
export {ScreenshotQuota} from "../src/screenshot-quota.js";
export default {fetch(request,env,ctx) {
  return worker.fetch(request,{...env,SCREENSHOT_RATE_LIMIT:{limit:async()=>({success:true})}},ctx);
}};
