import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { InboxItem, ReplyPayload } from "./relay/types.js";

// One runtime owns each work directory. SQLite releases the writer lock on
// process death, even if the worker was killed in the middle of an API call.
export class RuntimeStore {
  private readonly lock: DatabaseSync;
  private readonly db: DatabaseSync;
  constructor(dir: string) {
    mkdirSync(dir,{recursive:true,mode:0o700});
    this.lock = new DatabaseSync(join(dir,"owner.sqlite"));
    try {
      this.lock.exec("BEGIN EXCLUSIVE");
      const path = join(dir,"runtime.sqlite");
      this.db = new DatabaseSync(path);
      chmodSync(path,0o600);
      this.db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS records (
          scope TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(scope,id)
        );
        CREATE TABLE IF NOT EXISTS inbox (
          id TEXT PRIMARY KEY, digest TEXT NOT NULL, item TEXT, reply TEXT,
          done INTEGER NOT NULL DEFAULT 0,
          attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0
        );
      `);
    } catch (err) {
      this.lock.close();
      throw err;
    }
  }
  close() { this.db.close(); this.lock.close(); }
  // JSON imports are one-way, transactional, and never modify the original.
  importOnce(scope:string, path:string, key?:(row:any)=>string) {
    if(this.get("migrated",scope)) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if(existsSync(path)){
        const old = JSON.parse(readFileSync(path,"utf8").trim() || "{}");
        if(!old || typeof old!=="object" || Array.isArray(old)) throw Error("Invalid legacy store");
        for(const [id,row] of Object.entries(old)) this.put(scope,key?key(row):id,row);
      }
      this.put("migrated",scope,true);
      this.db.exec("COMMIT");
    }catch(e){this.db.exec("ROLLBACK");throw e;}
  }
  get<T>(scope:string,id:string):T|undefined {
    const row=this.db.prepare("SELECT data FROM records WHERE scope=? AND id=?").get(scope,id);
    return row ? JSON.parse(String(row.data)) : undefined;
  }
  all<T>(scope:string):T[] {
    return this.db.prepare("SELECT data FROM records WHERE scope=? ORDER BY rowid").all(scope)
      .map(row=>JSON.parse(String(row.data)));
  }
  put(scope:string,id:string,value:unknown) {
    this.db.prepare("INSERT OR REPLACE INTO records(scope,id,data) VALUES(?,?,?)")
      .run(scope,id,JSON.stringify(value));
  }
  enqueue(item:InboxItem) {
    const id=JSON.stringify([item.run_id,item.message_id]);
    const digest=createHash("sha256").update(JSON.stringify([
      item.kind,item.tool,item.args,item.type,item.webhook_id,item.body
    ])).digest("hex");
    this.db.prepare("INSERT OR IGNORE INTO inbox(id,digest,item) VALUES(?,?,?)")
      .run(id,digest,JSON.stringify(item));
    const row=this.db.prepare("SELECT digest FROM inbox WHERE id=?").get(id);
    if(row?.digest!==digest)throw Error("Conflicting relay message");
    return id;
  }
  defer(id:string,now=Date.now()){
    // Exhausted work remains available for inspection instead of silently disappearing.
    this.db.prepare(`UPDATE inbox SET attempts=attempts+1,
      retry_at=? + min(60000,2000 << min(attempts,5)),
      done=CASE WHEN attempts>=7 THEN 2 ELSE 0 END
      WHERE id=? AND done=0`).run(now,id);
  }
  due(now=Date.now()):InboxItem[]{
    return this.db.prepare("SELECT item FROM inbox WHERE done=0 AND retry_at>0 AND retry_at<=? ORDER BY retry_at,rowid LIMIT 32")
      .all(now).map(row=>JSON.parse(String(row.item)));
  }
  pending():InboxItem[] {
    return this.db.prepare("SELECT item FROM inbox WHERE done=0 ORDER BY rowid").all()
      .map(row=>JSON.parse(String(row.item)));
  }
  private active=new Map<string,Promise<ReplyPayload>>();
  async dispatch(id:string, work:()=>Promise<ReplyPayload>):Promise<ReplyPayload>{
    const row=this.db.prepare("SELECT reply FROM inbox WHERE id=?").get(id);
    if(!row) throw Error("Missing relay message");
    if(row.reply!==null)return JSON.parse(String(row.reply));
    const running=this.active.get(id);
    if(running)return running;
    const task=Promise.resolve().then(work).then(payload=>{
      this.db.prepare("UPDATE inbox SET reply=? WHERE id=?").run(JSON.stringify(payload),id);
      return payload;
    });
    this.active.set(id,task);
    try{return await task;}finally{this.active.delete(id);}
  }
  complete(id:string){
    this.db.prepare("UPDATE inbox SET done=1,item=NULL WHERE id=? AND reply IS NOT NULL").run(id);
  }
}
