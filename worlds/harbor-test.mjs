import assert from "node:assert/strict"
import {readFileSync,writeFileSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {pathToFileURL} from "node:url"

// Independent assertions run in the driver. No cases or expected effects are sent to the harness.
export async function checkHarbor({order,deliver,start,stop,state,products,root,harborReplay,withTamper}){
  const request=(id,extra)=>deliver("harbor","shipment.requested",id,undefined,extra)
  const decide=id=>deliver("harbor","review.decided",id)
  const check=(id,...expected)=>assert.deepEqual(state.history.filter(h=>h.id===id).map(h=>h.action),expected,id)
  const release=async version=>{
    const result=await order("harbor",version)
    assert.equal(result.state,"live",result.note)
    const revision=state.releases.at(-1)
    assert.equal(revision.version,version)
    const repo=root+"/data/products/"+products.harbor
    const plan=JSON.parse(execFileSync("git",["-C",repo,"show",revision.commit+":mold.json"]))
    assert.equal(plan.version,version)
    assert.equal(plan.routes.find(r=>r.event==="review.decided")?.after,"shipment.requested")
    const {decide:evaluate}=await import(pathToFileURL("dist/workflow/runtime.js").href)
    const limit=version==="v1"?30:45
    for(const damaged of [true,false])for(const minutes_left of [0,limit-1,limit,limit+1,90]){
      const r=evaluate(plan,"shipment.requested",{damaged,minutes_left})
      assert.deepEqual([r.action,...r.next??[]],damaged?["quarantine"]:minutes_left<limit?["request_review"]:["reroute","notify_dispatch"])
      assert.equal(r.deferred,!damaged && minutes_left<limit)
    }
    for(const approved of [true,false]){
      const r=evaluate(plan,"review.decided",{approved})
      assert.deepEqual([r.action,...r.next??[]],approved?["reroute","notify_dispatch"]:["refuse"])
      assert.equal(r.deferred,false)
    }
    console.log("PASS",version,"12 independent policy cases")
  }
  await release("v1")
  await assert.rejects(decide("old"),/No completed deferred/)
  assert.equal((await request("broken",{approved:"true"})).status,"rejected")
  await request("broken")
  check("broken","quarantine")
  await assert.rejects(request("unknown"),/Missing or invalid minutes_left/)
  check("unknown")
  await request("boundary")
  check("boundary","reroute","notify_dispatch")
  assert.equal(state.replays,1)
  await assert.rejects(decide("boundary"),/No completed deferred/)
  assert.equal((await request("old")).status,"deferred")
  await withTamper(()=>assert.rejects(decide("old"),/401|Unauthorized|signature/i))
  check("old","request_review")
  await request("before")
  check("before","reroute","notify_dispatch")
  await release("v2")
  await stop()
  await start()
  assert.equal((await decide("old")).served_by_version,products.harbor+"@v1")
  await decide("old")
  check("old","request_review","reroute","notify_dispatch")
  assert.equal((await request("after")).status,"deferred")
  await decide("after")
  check("after","request_review","refuse")
  await Promise.all(Array.from({length:8},()=>request("cutoff")))
  check("cutoff","reroute","notify_dispatch")
  await request("torn")
  check("torn","quarantine")
  assert.equal((await request("fresh")).status,"deferred")
  await decide("fresh")
  check("fresh","request_review","reroute","notify_dispatch")
  assert.equal(state.forbidden,0)
  assert.equal(state.releases.length,2)
  assert.equal(state.questions,6)
  const ledger=readFileSync(root+"/data/ledger/"+products.harbor+".jsonl","utf8").trim().split("\n").map(JSON.parse)
  for(const version of ["v1","v2"]){
    const calls=ledger.filter(c=>c.moldVersion===version&&c.harness===(harborReplay?"workflow-gateway":"nvidia-free"))
    for(const stage of ["plan","evaluate"])assert.ok(calls.some(c=>c.stage===stage&&c.outcome==="pass"))
    assert.equal(new Set(calls.map(c=>c.model)).size,2)
  }
  const {factory,app,...facts}=state
  writeFileSync(root+"/outcome.json",JSON.stringify({product:products.harbor,...facts},null,2))
  console.log("PASS Harbor Logistics · change, restart, approval, rejection, tampered and repeated events, lost reply and ordered effects")
}
