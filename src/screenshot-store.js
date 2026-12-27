// Private storage on SQLite-backed Durable Objects (Workers Free).
// Each UTC day is one object; hard 100-image / 50 MiB shard limits.
// No external object storage subscription or public bucket.
export const MAX_SCREENSHOT_BYTES = 512 * 1024;
const DAY_MS = 86400000;
export const SCREENSHOT_KEY = /^screenshots\/(\d{4}-\d{2}-\d{2})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg$/;

function dayStart(day) {
  const ms=Date.parse(day+"T00:00:00.000Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===day ? ms : NaN;
}
export function expirationForDay(day) { return dayStart(day)+30*DAY_MS; }

export class ScreenshotStore {
  constructor(ctx) { this.storage=ctx.storage; }
  async fetch(request) {
    const key=new URL(request.url).pathname.slice(1);
    const match=SCREENSHOT_KEY.exec(key);
    if(!match) return new Response(null,{status:404});
    const day=match[1], expires=expirationForDay(day);
    if(!Number.isFinite(expires)||Date.now()>=expires) return new Response(null,{status:404});
    if(request.method==="PUT") {
      // Never accept writing into an old or future day shard.
      if(day!==new Date().toISOString().slice(0,10)) return new Response(null,{status:409});
      if(Number(request.headers.get("content-length")||0)>MAX_SCREENSHOT_BYTES) return new Response(null,{status:413});
      const bytes=await request.arrayBuffer();
      if(bytes.byteLength<4||bytes.byteLength>MAX_SCREENSHOT_BYTES) return new Response(null,{status:413});
      // Schedule cleanup before storing the first image; an error fails closed.
      if(await this.storage.getAlarm()===null) await this.storage.setAlarm(expires);
      const sql=this.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS screenshots (id TEXT PRIMARY KEY, bytes BLOB NOT NULL)");
      const inserted=this.storage.transactionSync(()=>{
        const used=sql.exec("SELECT COUNT(*) AS n, COALESCE(SUM(length(bytes)),0) AS b FROM screenshots").one();
        if(used.n>=100||used.b+bytes.byteLength>100*MAX_SCREENSHOT_BYTES) return false;
        sql.exec("INSERT INTO screenshots (id,bytes) VALUES (?,?)",match[2],bytes);
        return true;
      });
      return new Response(null,{status:inserted?201:429});
    }
    if(!["GET","HEAD","DELETE"].includes(request.method)) return new Response(null,{status:405});
    const sql=this.storage.sql;
    // Reading a nonexistent/expired shard must not create tables or schedule alarms.
    if(!sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='screenshots'").toArray().length)
      return new Response(null,{status:404});
    if(request.method==="DELETE"){
      sql.exec("DELETE FROM screenshots WHERE id=?",match[2]);
      return new Response(null,{status:204});
    }
    const row=sql.exec("SELECT bytes FROM screenshots WHERE id=?",match[2]).toArray()[0];
    if(!row) return new Response(null,{status:404});
    return new Response(request.method==="HEAD"?null:row.bytes,{headers:{"Content-Type":"image/jpeg"}});
  }
  async alarm() {
    // This object belongs to exactly one UTC day; its alarm removes the shard.
    await this.storage.deleteAll();
  }
}

export async function screenshotStoreRequest(env,key,method,body) {
  const match=SCREENSHOT_KEY.exec(key);
  if(!match||!Number.isFinite(expirationForDay(match[1]))) return new Response(null,{status:404});
  const stub=env.SCREENSHOT_STORE.get(env.SCREENSHOT_STORE.idFromName("images:"+match[1]));
  return stub.fetch("https://screenshots.internal/"+key,{
    method,...(body?{body,headers:{"Content-Type":"image/jpeg"}}:{})
  });
}
