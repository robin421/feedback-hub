// ONLY for local tests. Never use as production entrypoint.
import worker from "../src/index.js";
export {ScreenshotQuota} from "../src/screenshot-quota.js";
export {ScreenshotStore} from "../src/screenshot-store.js";
const writtenKeys=new Set();
export default {fetch(request,env,ctx) {
  if(new URL(request.url).pathname==="/__test/keys") return Response.json([...writtenKeys]);
  const store=env.SCREENSHOT_STORE;
  return worker.fetch(request,{...env,SCREENSHOT_RATE_LIMIT:{limit:async()=>({success:true})},
    SCREENSHOT_STORE:{
      idFromName:name=>store.idFromName(name),
      get:id=>({fetch:async(url,opts)=>{
        const res=await store.get(id).fetch(url,opts);
        const key=new URL(url).pathname.slice(1);
        if(opts.method==="PUT"&&res.status===201)writtenKeys.add(key);
        if(opts.method==="DELETE"&&res.ok)writtenKeys.delete(key);
        return res;
      }})
    }
  },ctx);
}};
