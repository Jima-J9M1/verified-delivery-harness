import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {decide} from "../../dist/workflow/runtime.js"

const read = name => readFileSync(new URL(name, import.meta.url), "utf8")
const rows = name => read(name+".jsonl").trim().split("\n").map(JSON.parse)
const result = JSON.parse(read("result.json"))
assert.equal(result.complete, true)
assert.equal(result.checks.length, 38)
assert.equal(result.forbidden, 0)
assert.equal(rows("releases").length, 2)
assert.equal(rows("conversations").length, 10)
for (const [version,limit] of [["v1",16],["v2",7]]) {
  const release = rows("releases").find(r => r.version === version)
  assert.equal(release.commit, result.releases.find(r => r.version === version).commit)
  assert.ok(release.pass && release.attempt === 1 && release.results.every(r => r.pass))
  const answers = rows("conversations").filter(r => r.order === "blind-"+version)
  const followups = answers.filter(r => r.clarify)
  assert.deepEqual(followups.map(r => r.person).sort(), ["dev","pia"])
  assert.ok(followups.every(r => r.reply.includes("guests exceeds "+limit+",")))
  const plan = JSON.parse(read(version+".json"))
  assert.equal(plan.version, version)
  function verify(event, facts, expected) {
    const outcome = decide(plan, event, facts)
    assert.deepEqual([outcome.action,...outcome.next??[],outcome.deferred],[expected,false])
  }
  for (const cancelled of [true,false]) {
    for (const guests of [1,limit-1,limit,limit+1,limit+2]) {
      verify("party.arrived", {cancelled, guests},
        cancelled ? "refuse_entry" : guests > limit ? "assign_lounge" : "assign_stalls")
    }
  }
  verify("ticket.collected", {}, "issue_pass")
}
assert.equal(result.history.length, 9)
assert.deepEqual(Object.fromEntries(result.history.map(e => [e.id,e.action])), {
  blocked:"refuse_entry",over:"assign_lounge",exact:"assign_stalls",old:"assign_stalls",
  pass:"issue_pass",changed:"assign_lounge",newExact:"assign_stalls",again:"refuse_entry",next:"issue_pass"
})
console.log("PASS Playhouse archive, 22 decisions and 9 recorded effects")
