import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {decide} from "../../dist/workflow/runtime.js"

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8")
const rows=name=>read(name+".jsonl").trim().split("\n").map(JSON.parse)
for(const n of ["07","08"]){
  const dir="attempt-"+n+"/"
  const result=JSON.parse(read(dir+"result.json"))
  const plan=JSON.parse(read(dir+"v1.json"))
  const interviews=rows(dir+"conversations")
  assert.ok(result.complete && result.forbidden===0)
  assert.equal(result.checks.length,n==="07"?22:24)
  assert.equal(interviews.length,result.questions)
  assert.equal(result.releases.length,1)
  assert.equal(rows(dir+"releases")[0].commit,result.releases[0].commit)
  assert.match(read(dir+"status.txt"),/blind-v2 failed Unconfirmed staff policy/)
  if(n==="08")assert.ok(interviews.some(r=>r.order==="blind-v2" && r.clarify && /restricted/i.test(r.question)))
  for(const [event,after,field,yes,no] of [
    ["loan.opened",undefined,"restricted",["decline_loan",false],["ask_curator",true]],
    ["curator.decided","loan.opened","endorsed",["ask_registrar",true],["decline_loan",false]],
    ["registrar.decided","curator.decided","released",["hand_over","send_receipt",false],["decline_loan",false]]
  ]){
    assert.equal(plan.routes.find(r=>r.event===event).after,after)
    assert.throws(()=>decide(plan,event,{}),/Missing or invalid/)
    for(const value of [true,false]){
      const rule=decide(plan,event,{[field]:value})
      assert.deepEqual([rule.action,...rule.next??[],rule.deferred],value?yes:no)
    }
  }
  assert.deepEqual(result.history.map(r=>r.action),["decline_loan","ask_curator","decline_loan","ask_curator","ask_registrar","decline_loan","ask_curator","ask_registrar","hand_over","send_receipt"])
  console.log("PASS Canopy archive",n)
}
