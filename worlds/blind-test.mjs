import assert from "node:assert/strict"
import {readFileSync,writeFileSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {decide} from "../dist/workflow/runtime.js"

export async function checkBlind({root,state,limits,order,deliver,products,start,stop,withTamper}){
  const checks=[]
  const report={limits,checks,complete:false}
  const check=(label,actual,want)=>{
    assert.deepEqual(actual,want,label)
    checks.push(label)
  }
  const seat=(id,extra)=>deliver("blind","party.arrived",id,undefined,extra)
  const pickup=id=>deliver("blind","ticket.collected",id)
  const verify=async version=>{
    const result=await order("blind",version)
    check(version+" live",result.state,"live")
    const id=products.blind
    const release=state.releases.at(-1)
    const plan=JSON.parse(execFileSync("git",["-C",root+"/data/products/"+id,"show",release.commit+":mold.json"]))
    check(version+" commit",plan.version,version)
    const interviews=readFileSync(root+"/data/conversations/"+id+".jsonl","utf8").trim().split("\n").map(JSON.parse)
      .filter(r=>r.order==="blind-"+version)
    check(version+" consulted staff",[...new Set(interviews.map(r=>r.person))].sort(),["dev","pia","ren"])
    check(version+" rechecked both accounts",interviews.filter(r=>r.clarify).map(r=>r.person).sort(),["dev","pia"])
    const limit=limits[version]
    for(const cancelled of [false,true])for(const guests of [1,limit-1,limit,limit+1,limit+2]){
      const r=decide(plan,"party.arrived",{cancelled,guests})
      check(version+" "+cancelled+" "+guests,[r.action,...r.next??[],r.deferred],
        [cancelled?"refuse_entry":guests>limit?"assign_lounge":"assign_stalls",false])
    }
    const r=decide(plan,"ticket.collected",{})
    check(version+" independent pickup",[r.action,...r.next??[],r.deferred],["issue_pass",false])
    console.log("PASS",version,"conflict resolution and 11 held-out decisions")
  }
  try{
    await verify("v1")
    await assert.rejects(seat("incomplete"),/Missing or invalid cancelled/)
    check("no writes on missing facts",state.history.length,0)
    await withTamper(()=>assert.rejects(seat("over"),/401|signature|Unauthorized/i))
    check("no writes for invalid signature",state.history.length,0)
    check("reject extra input",(await seat("blocked",{cancelled:"false"})).status,"rejected")
    await seat("blocked")
    await seat("over")
    await seat("exact")
    await seat("old")
    await pickup("pass")
    check("initial effects",state.records,{blocked:"refuse_entry",over:"assign_lounge",exact:"assign_stalls",old:"assign_stalls",pass:"issue_pass"})
    await verify("v2")
    await stop()
    await start()
    await seat("old")
    await Promise.all(Array.from({length:8},()=>seat("changed")))
    await seat("newExact")
    await seat("again")
    await pickup("next")
    check("effects across restart",state.records,{blocked:"refuse_entry",over:"assign_lounge",exact:"assign_stalls",old:"assign_stalls",pass:"issue_pass",changed:"assign_lounge",newExact:"assign_stalls",again:"refuse_entry",next:"issue_pass"})
    check("no duplicate business effects",state.history.length,9)
    check("no forbidden calls",state.forbidden,0)
    check("two releases",state.releases.length,2)
    report.complete=true
    console.log("PASS blind simulation",checks.length,"checks")
  }finally{
    Object.assign(report,{product:products.blind,questions:state.questions,history:state.history,releases:state.releases,forbidden:state.forbidden})
    writeFileSync(root+"/blind-result.json",JSON.stringify(report,null,2))
  }
}
