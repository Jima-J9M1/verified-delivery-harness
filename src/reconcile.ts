import {existsSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";

// Read-only comparison. Never infer that a missing local record authorizes
// a new business action. Only IDs, counts and version labels leave this tool.
export function reconcile(root:string){
  function lines(path:string){
    return existsSync(path)?readFileSync(path,"utf8").split("\n").filter(Boolean).map(line=>JSON.parse(line)):[];
  }
  const dir=resolve(root,"shift");
  const state=resolve(dir,"desk.json");
  const desk=existsSync(state)?JSON.parse(readFileSync(state,"utf8")):undefined;
  const seen=new Set<string>(), settled=new Set<string>(), requested=new Set<string>();
  const external=new Set<string>(), unmatched=new Set<string>();
  for(const event of lines(resolve(dir,"events.jsonl"))){
    if(event.kind==="delivery" && event.p?.ticket_id)seen.add(event.p.ticket_id);
    if(event.kind==="tool" && event.name==="payments_refund" && event.response?.refund_id)
      requested.add(event.response.refund_id);
    if(event.kind==="callback" && event.type==="refund.settled" && event.b?.status==="settled" && event.b.refund_id)
      settled.add(event.b.refund_id);
    if(event.kind==="callback-unmatched" && event.rid)unmatched.add(event.rid);
  }
  for(const row of lines(resolve(dir,"secondary.jsonl"))){
    if(row.name==="payments_refund" && row.response?.refund_id){
      external.add(row.response.refund_id);
      requested.add(row.response.refund_id);
    }
  }
  const file=resolve(root,"runtime.sqlite");
  const queue:Record<string,number>={pending:0,complete:0,quarantined:0};
  if(existsSync(file)){
    const db=new DatabaseSync(file,{readOnly:true});
    try{
      for(const row of db.prepare("SELECT done,count(*) AS total FROM inbox GROUP BY done").all()){
        queue[["pending","complete","quarantined"][Number(row.done)]!]=Number(row.total);
      }
    }finally{db.close();}
  }
  return {
    received:seen.size, saved:desk?Object.keys(desk.tickets).length:null,
    missingTickets:[...seen].filter(id=>!Object.hasOwn(desk?.tickets??{},id)),
    refunds:requested.size,settled:settled.size,
    awaitingSettlement:[...requested].filter(id=>!settled.has(id)),
    unknownSettlements:[...settled].filter(id=>!requested.has(id)),
    unmatchedCallbacks:[...unmatched],secondaryRefunds:[...external],
    queue:existsSync(file)?queue:null
  };
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const root=process.argv[2];
  if(!root||!existsSync(root))throw Error("Pass the path to an existing runtime directory");
  const report=reconcile(root);
  console.log(JSON.stringify(report,null,2));
  if(report.missingTickets.length||report.unknownSettlements.length||
    report.unmatchedCallbacks.length||report.awaitingSettlement.length||
    report.queue?.quarantined||report.queue?.pending)process.exitCode=2;
}
