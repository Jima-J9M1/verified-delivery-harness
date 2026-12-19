import {readFileSync} from "node:fs"
import assert from "node:assert/strict"

export function ollamaEnv(){
  return {
    HARNESS_WORKFLOW_PROVIDER:"ollama",
    HARNESS_OLLAMA_HOST:process.env.HARNESS_OLLAMA_HOST??"127.0.0.1",
    HARNESS_BUILDER_MODEL:process.env.HARNESS_BUILDER_MODEL??"qwen2.5:3b",
    HARNESS_EXAMINER_MODEL:process.env.HARNESS_EXAMINER_MODEL??"llama3.2:3b"
  }
}

export function verifyPair(root,product,env,versions){
  const rows=folder=>readFileSync(root+"/data/"+folder+"/"+product+".jsonl","utf8").trim().split("\n").map(JSON.parse)
  const calls=rows("model-calls")
  const ledger=rows("ledger").filter(r=>r.harness==="ollama")
  assert.equal(ledger.length,calls.length)
  for(const version of versions){
    const samples=calls.filter(r=>r.version===version)
    assert.ok(samples.some(r=>r.role==="builder"))
    assert.equal(samples.filter(r=>r.role==="examiner").length,1)
    assert.equal(new Set(samples.map(r=>r.family)).size,2)
    assert.equal(new Set(samples.map(r=>r.digest)).size,2)
  }
  for(const [i,c] of calls.entries()){
    assert.equal(c.model,c.role.startsWith("examiner")?env.HARNESS_EXAMINER_MODEL:env.HARNESS_BUILDER_MODEL)
    assert.equal(ledger[i].model,c.model)
    assert.equal(ledger[i].costUsd,0)
    assert.equal(ledger[i].outcome,"pass")
    assert.ok(c.tokensIn>0 && c.tokensOut>0)
    assert.equal(ledger[i].tokensIn,c.tokensIn)
    assert.equal(ledger[i].tokensOut,c.tokensOut)
  }
  console.log("PASS distinct Ollama families",Array.from(new Set(calls.map(r=>r.family))),calls.length,"calls",
    calls.reduce((n,c)=>n+c.tokensIn+c.tokensOut,0),"tokens")
}
