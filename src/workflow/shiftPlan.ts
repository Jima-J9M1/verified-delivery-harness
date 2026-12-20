import { z } from "zod";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { OrderRecord } from "../orders.js";
import type { RuntimeStore } from "../storage.js";

const entry=z.object({request:z.string().min(1),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const plan=z.object({client:z.string().min(1),v1:entry,v2:entry.optional()}).strict();

// Only a trusted operator may write the plan and modules. One persistent
// volume belongs to one run and product, including after a worker restart.
export function approvedShift(dir:string,order:OrderRecord,db:RuntimeStore){
  const expected=plan.parse(JSON.parse(readFileSync(resolve(dir,"plan.json"),"utf8")));
  const version=order.kind==="new_product"?"v1":"v2";
  const candidate=expected[version];
  if(!candidate || expected.client!==order.client_name || candidate.request!==order.request_text)
    throw Error("No reviewed release matches this order");
  const owner=JSON.stringify([order.run_id,order.product_id]);
  const bound=db.get<string>("shift","owner");
  if(bound!==owner && (bound!==undefined || version!=="v1"))throw Error("Wrong shift owner");
  const prior=db.get<string>("shift",version);
  const binding=JSON.stringify([order.order_id,candidate.sha256]);
  if(prior!==undefined && prior!==binding)throw Error("Release already assigned");
  db.put("shift","owner",owner);
  db.put("shift",version,binding);
  return candidate.sha256;
}
