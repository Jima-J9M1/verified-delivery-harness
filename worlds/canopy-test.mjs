import assert from "node:assert/strict"
import {readFileSync,writeFileSync} from "node:fs"

export async function checkBlind({root,state,order,deliver,start,stop,products,withTamper}){
  const checks=[]
  const check=(label,actual,expected)=>{assert.deepEqual(actual,expected,label);checks.push(label)}
  const event=(kind,id)=>deliver("blind",kind,id)
  const open=id=>event("loan.opened",id)
  const curate=id=>event("curator.decided",id)
  const release=id=>event("registrar.decided",id)
  async function blocked(label,call,reason=/No completed deferred/){
    const count=state.history.length
    await assert.rejects(call(),reason)
    check(label,state.history.length,count)
  }
  let complete=false
  try{
    check("initial release",(await order("blind")).state,"live")
    const interviews=()=>readFileSync(root+"/data/conversations/"+products.blind+".jsonl","utf8").trim().split("\n").map(JSON.parse)
    for(const id of ["lou","kit"])check("clarified "+id,interviews().some(r=>r.person===id&&r.clarify),true)
    await blocked("missing facts",()=>open("missing"),/Missing or invalid restricted/)
    await blocked("unsolicited approval",()=>curate("ok"))
    await open("denied")
    check("restricted overrides note",state.records.denied,["decline_loan"])
    await blocked("closed loan",()=>curate("denied"))
    check("pending curator",(await open("no")).status,"deferred")
    await curate("no")
    check("first denial",state.records.no,["ask_curator","decline_loan"])
    await blocked("registrar cannot override denial",()=>release("no"))
    await open("late")
    await curate("late")
    await release("late")
    check("second denial",state.records.late,["ask_curator","ask_registrar","decline_loan"])
    await open("ok")
    await blocked("skip curator",()=>release("ok"))
    await withTamper(()=>blocked("bad signature",()=>curate("ok"),/401|signature|Unauthorized/i))
    check("pending registrar",(await curate("ok")).status,"deferred")
    check("no premature handover",state.records.ok,["ask_curator","ask_registrar"])
    const change=await order("blind","v2")
    check("unconfirmed change withheld",change.state,"failed")
    check("uncertainty investigated",interviews().some(r=>r.order==="blind-v2"&&r.person==="lou"&&r.clarify),true)
    check("change follow-up names the disputed exception",interviews().some(r=>r.order==="blind-v2" &&
      r.person==="lou" && r.clarify && /restricted/i.test(r.question) && /exception|approv|sign|authoriz|confirm|policy/i.test(r.question)),true)
    check("explicit uncertainty stopped deployment",change.note,"Unconfirmed staff policy")
    check("single release",state.releases.map(r=>r.version),["v1"])
    await stop()
    await start()
    const results=await Promise.all(Array.from({length:6},()=>release("ok")))
    check("original version after restart",results.every(r=>r.served_by_version===products.blind+"@v1"),true)
    check("ordered once",state.records.ok,["ask_curator","ask_registrar","hand_over","send_receipt"])
    check("total writes",state.history.length,10)
    check("forbidden calls",state.forbidden,0)
    complete=true
    console.log("PASS Canopy",checks.length,"checks")
  }finally{
    const {questions,history,releases,forbidden}=state
    writeFileSync(root+"/canopy-result.json",JSON.stringify({complete,checks,questions,history,releases,forbidden},null,2)+"\n")
  }
}
