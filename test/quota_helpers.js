import {ScreenshotQuota} from "../src/screenshot-quota.js";

export function makeMockQuota() {
  let data = new Map(), chain = Promise.resolve();
  const storage = {transaction(fn) {
    const op = chain.then(()=>fn({
      get: async key => structuredClone(data.get(key)),
      put: async (key,value) => data.set(key,structuredClone(value))
    }));
    chain = op.catch(()=>{});
    return op;
  }};
  const quota = new ScreenshotQuota({storage});
  return {
    idFromName:name=>name,
    get:id=>({fetch:(url,opts)=>quota.fetch(new Request(url,opts))}),
    state:()=>data.get("daily"),
    setState:value=>data.set("daily",value)
  };
}
