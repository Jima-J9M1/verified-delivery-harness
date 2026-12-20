import {z} from "zod";
import type { RuntimeStore } from "../storage.js";

const identity=z.string().trim().min(1);
const request=z.object({
  subject:identity, channel:identity, amount:z.number().int().nonnegative().safe()
});
const decision=z.object({
  approval_id:identity, subject:identity, amount:z.number().int().nonnegative().safe(),
  by:identity, decision:z.enum(["approved","rejected","denied"])
});
export const authorityMap=z.record(identity,z.array(identity).nonempty());
type Request=z.infer<typeof request>;
type Decision=z.infer<typeof decision>;

// Callback identity must come from the authenticated relay. A fresh service
// read must independently agree before the shift module sees "approved".
export class ApprovalGuard {
  constructor(private db:RuntimeStore,private run:string,private actors:z.infer<typeof authorityMap>){}
  private key(id:string){return JSON.stringify([this.run,identity.parse(id)]);}
  register(id:string,values:unknown) {
    const key=this.key(id), row=request.parse(values);
    const original=this.db.get<Request>("approval",key);
    if(original && JSON.stringify(original)!==JSON.stringify(row))throw Error("Conflicting approval request");
    this.db.put("approval",key,row);
  }
  // A mismatched actor can trigger one clarification on the original channel.
  // Never use callback-supplied routing and never turn a mismatch into approval.
  async clarifyActor(input:unknown,post:(channel:string,id:string)=>Promise<void>){
    const event=decision.parse(input), key=this.key(event.approval_id);
    const expected=this.db.get<Request>("approval",key);
    if(!expected || expected.subject!==event.subject || expected.amount!==event.amount ||
       !Object.hasOwn(this.actors,expected.channel) || this.actors[expected.channel]!.includes(event.by) ||
       this.db.get("decision",key))return false;
    if(!this.db.get("clarified",key)){
      await post(expected.channel,event.approval_id);
      this.db.put("clarified",key,true);
    }
    return true;
  }
  record(input:unknown) {
    const event=decision.parse(input), key=this.key(event.approval_id);
    const expected=this.db.get<Request>("approval",key);
    if(!expected || expected.amount!==event.amount || expected.subject!==event.subject ||
      !Object.hasOwn(this.actors,expected.channel) || !this.actors[expected.channel]!.includes(event.by))
      throw Error("Approval evidence mismatch");
    const old=this.db.get<Decision>("decision",key);
    if(old && JSON.stringify(old)!==JSON.stringify(event))throw Error("Conflicting approval decision");
    this.db.put("decision",key,event);
  }
  verify(id:string,input:unknown){
    const key=this.key(id), expected=this.db.get<Request>("approval",key);
    const row=request.extend({status:z.enum(["approved","pending","rejected","denied"]),by:identity.optional(),
      approval_id:identity.optional()}).parse(input);
    if(!expected || expected.amount!==row.amount || expected.subject!==row.subject ||
        expected.channel!==row.channel || (row.approval_id && row.approval_id!==id))
      throw Error("Approval readback mismatch");
    if(row.status!=="approved")return row;
    const event=this.db.get<Decision>("decision",key);
    if(!event)return {...row,status:"pending"};
    if(event.decision!=="approved" || (row.by && event.by!==row.by) ||
       !Object.hasOwn(this.actors,row.channel) || !this.actors[row.channel]!.includes(event.by))
      throw Error("Conflicting approval evidence");
    return row;
  }
}
