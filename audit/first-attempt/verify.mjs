import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {decide} from "../../dist/workflow/runtime.js"

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8")
const json=name=>JSON.parse(read(name+".json"))
const rows=name=>read(name+".jsonl").trim().split("\n").map(JSON.parse)
const report=json("report")
assert.deepEqual(report.runs.map(r=>r.key),["seed","press","wardrobe","rail"])
const effects={
  seed:[],rail:[],
  press:["a/block_job","b/block_job","c/return_proof","d/queue_job","d/alert_operator"],
  wardrobe:["clean/restock","clean/notify_desk","pass/request_inspection","pass/restock","pass/notify_desk","fail/request_inspection","fail/send_repair"]
}
let passed=0,calls=0,input=0,output=0
for(const run of report.runs){
  const key=run.key
  const data=json(key+"/result")
  assert.ok(run.unchanged)
  assert.equal(data.key,key)
  assert.equal(run.pass,data.complete && run.exit===0)
  assert.equal(run.checks,data.checks.length)
  assert.equal(data.questions,rows(key+"/conversations").length)
  assert.equal(data.forbidden,0)
  assert.deepEqual(data.history.map(e=>e.id+"/"+e.action),effects[key])
  if(run.pass){
    passed++
    assert.equal(data.releases.length,1)
    const release=rows(key+"/releases").find(r=>r.commit===data.releases[0].commit)
    assert.ok(release.pass && release.results.every(r=>r.pass))
  }else{
    assert.equal(data.failedAt,"release v1")
    assert.deepEqual(data.releases,[])
  }
  for(const c of rows(key+"/ledger").filter(c=>c.model!=="none")){
    assert.equal(c.harness,"nvidia-free")
    calls++
    input+=c.tokensIn
    output+=c.tokensOut
  }
}
assert.equal(passed,report.passed)
assert.equal(passed,2)
const seed=rows("seed/conversations").map(r=>r.reply).join(" ")
assert.match(seed,/seeds less than 12/)
assert.doesNotMatch(seed,/seed_count/)
for(const i of [1,2]){
  const draft=json("seed/v1-builder-"+i)
  assert.ok(draft.routes[0].rules.some(r=>r.condition?.field==="seed_count"))
  const plan=json("rail/rejected-"+i)
  for(const kilograms of [17,18,19]){
    const r=decide(plan,"parcel.scanned",{kilograms})
    assert.deepEqual([r.action,...r.next??[]],kilograms>18?["route_cart"]:["route_belt","send_tracking"])
  }
}
const exam=json("rail/v1-examiner-1").cases[1]
assert.equal(exam.facts["weigh_parcel.kilograms"],18)
assert.deepEqual(exam.actions,["route_cart"])
for(const gate of rows("rail/releases")){
  assert.deepEqual(gate.results.filter(r=>!r.pass).map(r=>r.id),["case-1"])
}
console.log("Archive verified",{passed,worlds:report.runs.length,calls,input,output})
