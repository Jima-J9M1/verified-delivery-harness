import assert from "node:assert/strict"
import {readFileSync,readdirSync} from "node:fs"
import {decide} from "../../dist/workflow/runtime.js"
import {compileDraft} from "../../dist/workflow/structured.js"

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8")
const json=path=>JSON.parse(read(path+".json"))
const attempts=readdirSync(new URL(".",import.meta.url)).filter(p=>/^attempt-\d+$/.test(p))
for(const n of [1,2])assert.ok(compileDraft(json("attempt-01/v1-builder-"+n)).length)
const directory=attempts.findLast(d=>json(d+"/result").complete)
assert.ok(directory,"No complete trial")
const result=json(directory+"/result")
const releases=read(directory+"/releases.jsonl").trim().split("\n").map(JSON.parse)
assert.equal(releases.length,2)
for(const [i,v] of ["v1","v2"].entries()){
  const plan=json(directory+"/"+v)
  assert.equal(releases[i].commit,result.releases[i].commit)
  assert.ok(releases[i].pass)
  assert.equal(plan.version,v)
  for(const cloudy of [true,false])for(let minutes=-1;minutes<=90;minutes++){
    const r=decide(plan,"session.requested",{"read_weather.cloudy":cloudy,"read_clock.minutes_left":minutes})
    assert.deepEqual([r.action,...r.next??[],r.deferred],cloudy?["cancel_session",false]:
      minutes<result.limits[v]?["ask_duty",true]:["book_scope","notify_guest",false])
  }
  for(const approved of [true,false]){
    const r=decide(plan,"duty.decided",{approved})
    assert.deepEqual([r.action,...r.next??[],r.deferred],approved?["book_scope",i?"notify_guide":"notify_guest",false]:["decline_session",false])
  }
}
assert.deepEqual([result.failures,result.replays,result.forbidden],[1,1,0])
assert.equal(result.history.length,17)
const actions=id=>result.history.filter(e=>e.id===id).map(e=>e.action)
assert.deepEqual(actions("old"),["ask_duty","book_scope","notify_guest"])
assert.deepEqual(actions("later"),["ask_duty","book_scope","notify_guide"])
assert.deepEqual(actions("boundary"),["book_scope","notify_guest"])
console.log("PASS",directory,"372 decisions, original drafts and changeover history")
