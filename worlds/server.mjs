import {harbor} from "./harbor.mjs"
import express from "express"
import {randomUUID} from "node:crypto"
import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js"
import {StreamableHTTPServerTransport} from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import {z} from "zod"
import {nightjar,archive,studio,gallery,copper,quay,meridian,spindle,tideway,parcel} from "./scenarios.mjs"
import {cases,gradeSpindle,gradeTideway} from "./examiner.mjs"

export async function serve(includeModel=false,includeGateway=false,includeParcel=false,includeHarbor=false,blind=null) {
  const app=express()
  app.use(express.json())
  const states={}
  for (const [key,spec] of Object.entries(blind?{blind}:includeHarbor?{harbor}:{nightjar,archive,studio,quay,meridian,spindle,tideway,...(includeParcel?{parcel}:{}),...(includeGateway?{copper}:{}),...(includeModel?{gallery}:{})})) {
    const state=states[key]={factory:randomUUID(),app:randomUUID(),revision:"v1",records:{},history:[],
      releases:[],exam:[],questions:0,replays:0,failures:0,forbidden:0}
    const effects=new Map()
    let lost=false
    app.post("/"+key,async(req,res)=>{
      const auth=req.get("authorization")
      const factory=auth==="Bearer "+state.factory
      if (!factory && auth!=="Bearer "+state.app) return res.sendStatus(401)
      const server=new McpServer({name:key,version:"1"})
      function tool(name,inputSchema,fn,annotations={}){
        server.registerTool(name,{inputSchema,annotations,title:spec.titles?.[name]},async args=>{
          const data=await fn(args)
          const body={ok:true,data}
          return {structuredContent:body,content:[{type:"text",text:JSON.stringify(body)}]}
        })
      }
      if (factory) {
        tool("view",{order_id:z.string()},()=>({
          request:spec.changes[state.revision]??spec.request,revision:state.revision,
          arguments:spec.arguments,numeric_field:spec.numeric_field,events:spec.events,personas:spec.people.map(([id,role,q,,can_clarify])=>({id,role,can_clarify,...(q?{suggested_questions:[q]}:{})}))
        }))
        tool("ask_person",{persona_id:z.string(),question:z.string()},({persona_id,question})=>{
          const p=spec.people.find(([id])=>id===persona_id)
          if(key==="blind"){
            if(!p||++state.questions>60||question.length>1400)throw Error("Interview refused")
            if(spec.answer)return {reply:spec.answer(state,persona_id,question)}
            const recheck=/recheck/i.test(question) && /guests/i.test(question)
            if(!recheck && !/rules|policy|seating|collection/i.test(question))return {reply:"Please ask about our work."}
            return {reply:p[3](state.revision,recheck)}
          }
          if(spec.clarify && p?.[4] && question.includes("which source supplies")){
            if(++state.questions>60)throw Error("Question budget exhausted")
            state.clarifications??=[]
            state.clarifications.push(question)
            return {reply:spec.clarify(state.revision,question,persona_id)}
          }
          const clarify=p?.[4] && question!==p[2] && /recheck/i.test(question)
          if (!p||(!clarify && p[2]!==question)||++state.questions>60) throw Error("Interview refused")
          return {reply:p[3](state.revision,clarify,question)}
        })
        if (!spec.selfAssessed && !spec.numeric_field) {
          tool("practice_cases",{revision:z.string()},({revision})=>{
            if (revision!==state.revision) throw Error("Unknown revision")
            return cases(key,revision).map(([event,facts],i)=>({id:String(i),event,facts,payload:spec.samples?.[i]}))
          })
          tool("practice_grade",{revision:z.string(),attempts:z.array(z.object({
            arguments:z.record(z.string(),z.record(z.string(),z.string())).optional(),
            sources:z.array(z.string()).optional(),after:z.string().optional(),id:z.string(),action:z.string(),deferred:z.boolean(),next:z.array(z.string()).optional()
          }))},({revision,attempts})=>{
            const expected=cases(key,revision)
            const pass=revision===state.revision&&expected.length===attempts.length&&
              expected.every(([event, ,action,deferred=false,next=[]],i)=>attempts[i].id===String(i)&&
                (key!=="tideway" || gradeTideway(attempts[i])) &&
                (key!=="spindle" || gradeSpindle(attempts[i])) &&
                (key!=="meridian" || JSON.stringify(attempts[i].sources)===JSON.stringify(["read_case","booking","venue"])) &&
                (key!=="quay" || (event==="load.requested"
                  ? JSON.stringify(attempts[i].sources)===JSON.stringify(["manifest","berth"]) && !attempts[i].after
                  : attempts[i].after==="load.requested" && JSON.stringify(attempts[i].sources)===JSON.stringify(["dispatch_log"]))) &&
                attempts[i].action===action&&attempts[i].deferred===deferred&&JSON.stringify(attempts[i].next??[])===JSON.stringify(next))
            state.exam.push({revision,pass})
            return {pass,count:expected.length,ordered_steps:true,arguments_verified:["spindle","tideway"].includes(key) && pass,contracts:["quay","meridian","spindle","tideway"].includes(key)}
          })
        }
        const activate=(version,commit)=>{
          if ((!spec.selfAssessed && !spec.numeric_field && !state.exam.at(-1)?.pass)||version!==state.revision||!commit) throw Error("Unverified")
          state.releases.push({version,commit})
          return {acknowledged:true}
        }
        tool("mark_build_complete",{order_id:z.string(),release:z.record(z.string(),z.unknown())},
          ({release})=>activate(release.version,release.commit_sha))
        tool("report_change_live",{order_id:z.string(),version:z.string(),commit_sha:z.string()},
          ({version,commit_sha})=>activate(version,commit_sha))
      }
      const authorize=()=>{
        if (factory||!state.releases.length){state.forbidden++;throw Error("Live token required")}
      }
      const ref=spec.reference??"id",writeRef=spec.writeRef??"id",dedupe=spec.key??"idempotency_key"
      const described=name=>spec.descriptions?.[name]?z.string().describe(spec.descriptions[name]):z.string()
      for (const [name,entities] of Object.entries(spec.reads)) {
        const readRef=spec.readRefs?.[name]??ref
        tool(name,{[readRef]:described(name)},({[readRef]:id})=>{
          if(factory && spec.practice){
            const records=spec.practice(state.revision)[name]
            if(!Object.hasOwn(records,id))throw Error("Unknown practice ID")
            state.practiceReads=(state.practiceReads??0)+1
            return {status:"ok",response:records[id]}
          }
          authorize()
          if(key==="quay" || key==="meridian")(state.lookups??=[]).push([name,id])
          if (!Object.hasOwn(entities,id)) return {status:"error",response:{error:"missing"}}
          return {status:"ok",response:spec.observe?.(state,name,id,entities[id])??entities[id]}
        },{readOnlyHint:true})
      }
      for (const name of spec.actions) {
        const extras=name===spec.bodyAction?{body:described(name)}:{}
        tool(name,{[writeRef]:z.string(),[dedupe]:z.string(),...extras},({[writeRef]:id,[dedupe]:k,body})=>{
          authorize()
          if (effects.has(k)) {
            if(effects.get(k)!==JSON.stringify([name,id,body]))throw Error("Conflicting operation")
            state.replays++
          } else {
            spec.apply(state,name,id,body)
            state.history.push({id,action:name})
            effects.set(k,JSON.stringify([name,id,body]))
            if (!lost && ((key==="nightjar" && name==="book_slot") || spec.loseReply?.(name,id))) {
              lost=true;state.failures++;throw Error("Simulated lost acknowledgment after write")
            }
          }
          if(name===spec.bodyAction && state.offline)throw Error("Reply acknowledgment lost")
          return {status:"ok",response:{saved:true}}
        },{idempotentHint:true})
      }
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined})
      await server.connect(transport)
      res.on("close",()=>{void transport.close();void server.close()})
      await transport.handleRequest(req,res,req.body)
    })
  }
  const listener=await new Promise(resolve=>{
    const s=app.listen(0,"127.0.0.1",()=>resolve(s))
  })
  return {states,base:"http://127.0.0.1:"+listener.address().port,close:()=>listener.close()}
}
