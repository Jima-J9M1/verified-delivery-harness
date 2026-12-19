import assert from "node:assert/strict"
import {execFileSync} from "node:child_process"
import {writeFileSync} from "node:fs"
import {decide} from "../dist/workflow/runtime.js"

export async function checkBlind({root,state,limits,order,deliver,products,start,stop,advance,withTamper}){
  const checks=[]
  const check=(label,actual,expected)=>{assert.deepEqual(actual,expected,label);checks.push(label)}
  const open=id=>deliver("blind","session.requested",id)
  const answer=id=>deliver("blind","duty.decided",id)
  const effects=(id,...actions)=>check("writes "+id,state.records[id]??[],actions)
  const release=async version=>{
    const result=await order("blind",version)
    check("activated "+version,result.state,"live")
    const commit=state.releases.at(-1).commit
    const plan=JSON.parse(execFileSync("git",["-C",root+"/data/products/"+products.blind,"show",commit+":mold.json"]))
    check("commit "+version,plan.version,version)
    const route=plan.routes.find(r=>r.event==="session.requested")
    check("sources "+version,[route.lookup,...route.additional??[]],["read_weather","read_clock"])
    const cutoff=limits[version]
    for(const cloudy of [false,true])for(const left of [0,cutoff-1,cutoff,cutoff+1,80]){
      const r=decide(plan,"session.requested",{"read_weather.cloudy":cloudy,"read_clock.minutes_left":left})
      check([version,cloudy,left].join(" "),[r.action,...r.next??[],r.deferred],
        cloudy?["cancel_session",false]:left<cutoff?["ask_duty",true]:["book_scope","notify_guest",false])
    }
    for(const approved of [true,false]){
      const r=decide(plan,"duty.decided",{approved})
      check(version+" approval "+approved,[r.action,...r.next??[],r.deferred],
        approved?["book_scope",version==="v1"?"notify_guest":"notify_guide",false]:["decline_session",false])
    }
  }
  let complete=false
  try{
    await release("v1")
    await assert.rejects(open("missing"),/Missing or invalid/)
    effects("missing")
    await open("cloud")
    effects("cloud","cancel_session")
    await open("boundary")
    effects("boundary","book_scope","notify_guest")
    check("lost response and recovered retry",[state.failures,state.replays],[1,1])
    await assert.rejects(answer("boundary"),/No completed deferred/)
    check("old pending",(await open("old")).status,"deferred")
    await release("v2")
    await open("early")
    effects("early","book_scope","notify_guest")
    state.elapsed=3
    advance(3)
    await stop()
    await start()
    check("frozen callback",(await answer("old")).served_by_version,products.blind+"@v1")
    effects("old","ask_duty","book_scope","notify_guest")
    await open("equal")
    effects("equal","book_scope","notify_guest")
    check("clock crossed threshold",(await open("later")).status,"deferred")
    await withTamper(()=>assert.rejects(answer("later"),/401|signature|Unauthorized/i))
    effects("later","ask_duty")
    await Promise.all(Array.from({length:6},()=>answer("later")))
    effects("later","ask_duty","book_scope","notify_guide")
    await open("no")
    await answer("no")
    effects("no","ask_duty","decline_session")
    await Promise.all(Array.from({length:6},()=>open("burst")))
    effects("burst","book_scope","notify_guest")
    check("clock readings",state.observations.filter(x=>x.name==="read_clock"&&["early","later"].includes(x.id)).map(x=>x.data.minutes_left),[limits.v2+2,limits.v2-1])
    check("writes",state.history.length,17)
    check("forbidden",state.forbidden,0)
    check("versions",state.releases.map(r=>r.version),["v1","v2"])
    complete=true
    console.log("PASS Moonrise",checks.length,"checks")
  }finally{
    const {history,observations,releases,questions,failures,replays,forbidden}=state
    writeFileSync(root+"/moonrise-result.json",JSON.stringify({complete,checks,limits,questions,history,observations,releases,failures,replays,forbidden},null,2)+"\n")
  }
}
