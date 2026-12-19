import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

interface Delivery {
  product: string;
  run?: string;
  requestId: string;
  kind: string;
  virtualTime: string;
  status: string;
  version?: string;
  elapsedMs: number;
  replay: boolean;
}

function scope(product:string,run?:string) {
  return createHash("sha256").update(JSON.stringify([product,run])).digest("hex");
}

export function recordDelivery(root:string, row: Delivery) {
  const dir = join(root,"deliveries");
  mkdirSync(dir,{recursive:true});
  const file = join(dir,scope(row.product,row.run)+".jsonl");
  appendFileSync(file,JSON.stringify({...row, recordedAt:new Date().toISOString()})+"\n");
}

// An explicit local reporting job. Only reads this product and run. Retries
// for the same virtual day replace a snapshot instead of sending messages.
export function dailySummary(root:string,product:string,run:string|undefined,day:string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("Invalid daily report date");
  const key = scope(product,run);
  const file = join(root,"deliveries",key+".jsonl");
  const rows: Delivery[] = existsSync(file)
    ? readFileSync(file,"utf8").split("\n").filter(Boolean).map(line=>JSON.parse(line)) : [];
  const counts = {handled:0, deferred:0, rejected:0, error:0};
  for (const row of rows) {
    if (row.kind.startsWith("schedule.") || row.replay || row.virtualTime.slice(0,10)!==day) continue;
    if (Object.hasOwn(counts,row.status)) counts[row.status as keyof typeof counts]++;
  }
  mkdirSync(join(root,"reports"),{recursive:true});
  writeFileSync(join(root,"reports",key+"-"+day+".json"),JSON.stringify({product,run,day,counts}));
  return counts;
}
