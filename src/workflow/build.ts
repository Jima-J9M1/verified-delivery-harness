import {MissingEvidence,clarifyIdentifier,confirmBoundary} from "./evidenceRepair.js";
import {adaptiveInterviews,interviewRound,openingQuestion,reconcileInterviews} from "./discovery.js";
import { compilerMessage, DraftRejected, MalformedDraft, recordDraft } from "./structured.js";
import { ollamaPair } from "./ollama.js";
import { verifyWorkflowCommit } from "./commitGate.js";
import { chat, portablePlan, verifyPortable, validateExam, missingExamInputs } from "./portable.js";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { askPerson, callComponentTool, callFactoryTool, clientFor, markBuildComplete,
  reportChangeLive, type WorldCredentials } from "../discovery/factoryWorldCalls.js";
import type { OrderRecord, OrderStore } from "../orders.js";
import { GateRejected, packageModule } from "../release/packagePolicy.js";
import { inferArguments } from "./infer.js";
import { binding, bindArguments, interviewRoutes, type Catalog } from "./interviews.js";
import type { IdempotencyStore } from "../idempotency.js";
import { type NumericGenerator, extractPlan, generate, generateExam, repair, verifyExpectations } from "./localModel.js";
import { decide, type Workflow } from "./runtime.js";

const briefSchema=z.object({
  request:z.string(), revision:z.string().regex(/^[\w.-]+$/),
  arguments:z.record(z.string(),z.record(z.string(),z.record(z.string(),z.string()))).optional(),
  numeric_field:z.string().regex(/^[A-Za-z_]\w*$/).optional(),
  events:z.record(z.string(),z.string().regex(/^[\w.]+$/)).default({}),
  personas:z.array(z.object({id:z.string(),role:z.string(),can_clarify:z.boolean().optional(),suggested_questions:z.array(z.string().trim().min(1)).default([])})).min(1)
});
const probes=z.array(z.object({id:z.string(),event:z.string(),facts:z.record(z.string(),z.unknown()),
  payload:z.record(z.string().regex(/^[A-Za-z_]\w*$/),z.string().trim().min(1).max(160)).optional()})).min(1);
const active=new Set<string>();

async function discoverTools(world:WorldCredentials) {
  const client=await clientFor(world);
  const catalog:Catalog=new Map();
  const advertised=new Set<string>();
  let scopedView=false;
  let cursor:string|undefined;
  do {
    const page=await client.listTools({cursor});
    for (const t of page.tools) {
      advertised.add(t.name);
      if(t.name==="view")scopedView=Object.hasOwn(t.inputSchema.properties??{},"order_id");
      const b=binding(t);
      if (b) catalog.set(t.name,b);
    }
    cursor=page.nextCursor;
  } while (cursor);
  return {catalog,advertised,scopedView};
}

async function examine(world:WorldCredentials, plan:Workflow,cases:z.infer<typeof probes>,evaluate:typeof decide) {
  const exercised=new Set<string>();
  const attempts=cases.map(c=>{
    const {action,deferred,priority,next}=evaluate(plan,c.event,c.facts);
    exercised.add(JSON.stringify([c.event,priority]));
    const route=plan.routes.find(r=>r.event===c.event)!;
    const contract=route.additional || route.after ?
      {sources:[route.lookup,...route.additional??[]],after:route.after} : {};
    return {...contract,...(c.payload?{arguments:route.args}:{}),id:c.id,action,deferred,...(next ? {next} : {})};
  });
  const verdict=z.object({pass:z.boolean(),count:z.number().int(),ordered_steps:z.boolean().optional(),contracts:z.boolean().optional(),arguments_verified:z.boolean().optional()}).parse(
    await callFactoryTool(world,"practice_grade",{revision:plan.version,attempts}));
  const covered=plan.routes.every(route=>route.rules.every(rule=>
    exercised.has(JSON.stringify([route.event,rule.priority]))));
  const verifiedSteps=!attempts.some(a=>a.next?.length) || verdict.ordered_steps===true;
  const verifiedContracts=!attempts.some(a=>a.sources) || verdict.contracts===true;
  const verifiedArgs=!cases.some(c=>c.payload) || verdict.arguments_verified===true;
  const pass=verifiedArgs && verifiedContracts && verifiedSteps && covered && verdict.pass && verdict.count===cases.length && new Set(cases.map(c=>c.id)).size===cases.length;
  return {pass,results:[{id:"external-examiner",description:cases.length+" practice cases",pass}]};
}

export async function buildWorkflow(order:OrderRecord, orders:OrderStore, root:string) {
  const product=order.product_id, id=order.order_id;
  const fail=(note:string)=>orders.update(id,{state:"failed",stage:"workflow_rejected",note});
  if (active.has(product)) return fail("Another release is in progress");
  active.add(product);
  try {
    const world=order.world;
    if (!world?.appToken || world.appToken===world.factoryToken) throw Error("Distinct app token required");
    const base=order.kind==="new_product" ? order : orders.all().find(o=>o.kind==="new_product" && o.product_id===product);
    if (!base || base.run_id!==order.run_id || base.world?.mcpUrl!==world.mcpUrl ||
        (order.kind==="change" && !base.workflow)) throw Error("Invalid change target");
    orders.update(id,{state:"discovering",stage:"interviews"});
    if(process.env.HARNESS_SHIFT==="1")return await (await import("./shift.js")).shiftBuild(order,orders,root);
    const rehearsal=process.env.HARNESS_FACTORY_REHEARSAL==="1";
    if(rehearsal){
      const view=await callFactoryTool(world,"view",{}) as {scenario?:{id?:string;instruction_md?:string}};
      if(view?.scenario?.id!=="factory-contract-check" || !view.scenario.instruction_md?.includes("stub release"))
        throw Error("Rehearsal requires the Factory contract check scenario");
      const version="contract-stub-"+createHash("sha256").update(id).digest("hex").slice(0,10);
      const release={product_id:product,version,commit_sha:"",repo_url:"",notes:"Transport test stub only"};
      if(order.kind==="new_product")await markBuildComplete(world,id,{version,notes:release.notes});
      else await reportChangeLive(world,id,version);
      orders.update(base.order_id,{workflow:{version,routes:[]},release,state:"live",stage:"contract_stub",note:release.notes});
      if(base!==order)orders.update(id,{release,state:"live",stage:"contract_stub",note:release.notes});
      return;
    }
    const {catalog,advertised,scopedView}=await discoverTools(world);
    const brief=briefSchema.parse(await callFactoryTool(world,"view",scopedView?{order_id:id}:{}));
    if (brief.request!==order.request_text || brief.revision===base.workflow?.version) throw Error("Stale or mismatched brief");
    const {catalog:appTools}=await discoverTools({mcpUrl:world.mcpUrl,factoryToken:world.appToken});
    for (const [name,b] of catalog) {
      if (JSON.stringify(appTools.get(name))!==JSON.stringify(b)) catalog.delete(name);
    }
    const discover=brief.personas.some(person=>!person.suggested_questions.length);
    const questions=brief.personas.flatMap(person=>{
      const prompts=person.suggested_questions.length?person.suggested_questions:
        [openingQuestion(person.role,Object.values(brief.events),[...catalog.keys()])];
      return prompts.map(question=>({person,question}));
    });
    let spent=0;
    await mkdir(join(root,"conversations"),{recursive:true});
    async function interview(index:number,clarify=false,custom?:string) {
      const {person,question:original}=questions[index]!;
      if (++spent>60) throw Error("Question budget exhausted");
      const question=custom ?? (clarify ? "Please recheck the exact boundaries and action order. "+original : original);
      const reply=await askPerson(world!,person.id,question);
      await appendFile(join(root,"conversations",product+".jsonl"),JSON.stringify({
        order:id,person:person.id,role:person.role,question,reply,clarify,at:new Date().toISOString()
      })+"\n");
      return reply;
    }
    const replies:string[]=[];
    const adaptive=discover && process.env.HARNESS_ADAPTIVE_INTERVIEWS==="1" &&
      process.env.HARNESS_WORKFLOW_PROVIDER==="nvidia-free" && brief.personas.every(p=>!p.suggested_questions.length);
    if(adaptive){
      const staff=brief.personas.map(({id,role})=>({id,role}));
      replies.push(...await adaptiveInterviews(staff,async(current,round,mode)=>{
        const query=(retry:boolean)=>chat("builder",{
          ...(mode==="review"?{interviewRound:round,mode,current,eventIds:Object.values(brief.events)}:{
          interviewRound:round,mode:mode==="verify" && order.kind==="change"?"change":mode,unasked:staff.filter(p=>!current.some(a=>a.person===p.id)).map(p=>p.id),request:brief.request,staff,current,eventIds:Object.values(brief.events),
          operations:[...catalog.keys()]}),...(retry?{formatReminder:"Use only the exact requested JSON keys."}:{})
        },root,order.run_id,product,brief.revision,(retry?200:100)+round).then(result=>interviewRound(mode,staff.map(p=>p.id),result));
        try{return await query(false);}
        catch(error){
          if(!(error instanceof MalformedDraft || error instanceof z.ZodError))throw error;
          try{return await query(true);}
          catch(second){
            if(second instanceof MalformedDraft || second instanceof z.ZodError)throw Error("Invalid interview JSON after retry");
            throw second;
          }
        }
      },(i,q,followup)=>interview(i,followup,q)));
    }else for (const i of questions.keys()) replies.push(await interview(i));
    if(discover){
      const verified=await reconcileInterviews(replies,(i,q)=>interview(i,true,q));
      replies.splice(0,replies.length,...verified);
    }
    const local = !advertised.has("practice_cases") && !advertised.has("practice_grade");
    const provider=process.env.HARNESS_WORKFLOW_PROVIDER;
    const pair=local && provider==="ollama"
      ? await ollamaPair({root,runId:order.run_id,product,version:brief.revision}) : undefined;
    const portable=local && (provider==="openai-compatible" || provider==="openrouter-free" || provider==="nvidia-free" || (!!pair && (!brief.numeric_field || !!brief.arguments)));
    const ask:NumericGenerator=pair?.numeric ?? ((role,input,attempt)=>
      generate(role,input,root,product,brief.revision,attempt));
    const workflowChat=pair?.workflow ?? ((role:"builder"|"examiner",input:unknown,attempt:number)=>
      chat(role,input,root,order.run_id,product,brief.revision,attempt));
    const samples=local ? [] : probes.parse(await callFactoryTool(world,"practice_cases",{revision:brief.revision}));
    const advisors=[...new Map(questions.flatMap(({person},index)=>
      person.can_clarify?[[person.id,index] as const]:[])).values()];
    async function clarifyField(event:string,target:string,paths:string[]){
      const question="For "+event+", which source supplies "+target+"? Choose one of "+
        paths.join(", ")+'. Reply "Use tool.field." or "Unsure."';
      const answers=new Set<string>();
      for(const index of advisors){
        const reply=await interview(index,true,question);
        const answer=/^Use ([A-Za-z_]\w*\.[A-Za-z_]\w*)\.$/.exec(reply.trim())?.[1];
        if(!answer || !paths.includes(answer)) throw Error("Unverified clarification for "+target);
        answers.add(answer);
      }
      if(answers.size!==1) throw Error("Conflicting clarifications for "+target);
      return [...answers][0]!;
    }
    async function confirmCase(field:string,value:number,actions:string[]){
      const question="Please recheck the current policy for "+field+" = "+value+
        ". Choose one action from "+actions.join(", ")+'. Reply "Use action_id." or "Unsure."';
      const answers=new Set<string>();
      for(const index of advisors){
        const reply=await interview(index,true,question);
        const action=/^Use ([A-Za-z_]\w*)\.$/.exec(reply.trim())?.[1];
        if(!action || !actions.includes(action)) throw Error("Unconfirmed examiner case");
        answers.add(action);
      }
      if(answers.size!==1) throw Error("Conflicting examiner confirmations");
      return [...answers][0]!;
    }
    async function practicePlan(){
      const plan=interviewRoutes(replies,catalog,brief.revision,brief.events);
      const inferred=await inferArguments(plan,samples.filter(s=>!Object.hasOwn(brief.arguments??{},s.event)),
        async(name,args)=>z.record(z.string(),z.unknown()).parse(await callComponentTool(world!,name,args)),
        advisors.length?clarifyField:undefined);
      return bindArguments(plan,{...inferred,...brief.arguments});
    }
    // A change can be a fragment. Preserve the original task separately
    // from the active revision and its freshly collected policy evidence.
    const task=order.kind==="change"
      ? {request:base.request_text,change:brief.request}
      : {request:brief.request};
    const context={...task,events:brief.events,tools:Object.fromEntries(catalog),arguments:brief.arguments,interviews:replies};
    // Hold the same independent examination fixed across compiler retries.
    let expectations:unknown;
    let original:unknown;
    let compilerFeedback:string|undefined;
    const askAll=async(q:string)=>{
      const answers:string[]=[];
      if(!adaptive || spent+questions.length>60 ||
         new Set(questions.map(x=>x.person.id)).size!==questions.length)return answers;
      for(const i of questions.keys())answers.push(await interview(i,true,q));
      return answers;
    };
    async function buildPortable(attempt:number){
      const input=attempt===1?context:{...context,prior:original,...(compilerFeedback?{compilerFeedback}:{})};
      const trace={order:id,version:brief.revision,attempt};
      try{
        original=await workflowChat("builder",input,attempt);
      }catch(err){
        if(!(err instanceof MalformedDraft))throw err;
        original=err.raw;
        compilerFeedback=err.message;
        await recordDraft(root,product,{...trace,draft:original,error:compilerFeedback});
        throw new DraftRejected(compilerFeedback);
      }
      let plan:Workflow;
      try{
        plan=portablePlan(original,replies,catalog,brief.events,brief.revision,brief.arguments);
      }catch(err){
        compilerFeedback=compilerMessage(err);
        if(attempt===1 && err instanceof MissingEvidence && adaptive){
          // The model's disputed value must already be supported. An answer
          // naming a field cannot authenticate an invented numeric threshold.
          const value=err.value;
          if(typeof value==="boolean" || replies.some(r=>r.match(/-?\d+(?:\.\d+)?/g)?.includes(String(value)))){
            const evidence=await clarifyIdentifier(err,askAll);
            if(evidence){
              replies.push(evidence);
              compilerFeedback+=" "+evidence;
            }
          }
        }
        await recordDraft(root,product,{...trace,draft:original,error:compilerFeedback});
        throw new DraftRejected(compilerFeedback);
      }
      await recordDraft(root,product,{...trace,draft:original,error:null});
      return plan;
    }
    async function candidate(attempt:number) {
      orders.update(id,{state:"building",stage:"compile"});
      if (local && !portable && (brief.arguments || !brief.numeric_field)) throw Error("No compatible examiner or declared numeric field");
      const evidence = {
        ...task,source:brief.numeric_field ?? "",
        actions:Object.fromEntries([...catalog].filter(([,b])=>b.kind==="write").map(([name,b])=>[name,b.title])),
        interviews:replies.slice(),
      };
      if (local && !portable && attempt===1) original=await ask("builder",evidence,attempt);
      const plan=portable ? await buildPortable(attempt) : local
        ? extractPlan(attempt===1 ? original : await repair(original,evidence,ask),
            evidence,catalog,brief.events,brief.revision)
        : await practicePlan();
      for(const previous of base?.workflow?.routes??[]){
        if(!previous.after) continue;
        const current=plan.routes.find(r=>r.event===previous.event);
        if(current?.after!==previous.after || JSON.stringify(current.args)!==JSON.stringify(previous.args) ||
           plan.bindings?.[current.lookup]?.ref!==base?.workflow?.bindings?.[previous.lookup]?.ref)
          throw Error("Incompatible continuation change");
      }
      const files={
        "mold.json":JSON.stringify(plan,null,2),
        "runtime.mjs":await readFile(new URL("./runtime.js",import.meta.url),"utf8"),
        "app.mjs":'import {decide} from "./runtime.mjs";\nconst plan='+JSON.stringify(plan)+';\nexport default (event,facts)=>decide(plan,event,facts);\n',
      };
      const release=await packageModule(root,order,product,plan.version,files,
        read=>verifyWorkflowCommit(read,files,async evaluate=>{
          orders.update(id,{state:"testing",stage:local?"local_examiner":"external_examiner"});
          if (portable) {
            if(!expectations){
              const exam=await workflowChat("examiner",context,attempt);
              try{expectations=validateExam(exam,catalog);}
              catch(error){
                if(provider!=="nvidia-free" || !(error instanceof z.ZodError))throw error;
                // Only schema diagnostics cross the boundary. The independent
                // examiner never receives planned decisions or expected results.
                expectations=validateExam(await workflowChat("examiner",{
                  ...context,validationErrors:compilerMessage(error)
                },attempt+1),catalog);
              }
              if(provider==="nvidia-free" || process.env.HARNESS_EXPAND_EXAM==="1"){
                const additionalInputs=missingExamInputs(expectations,replies);
                if(additionalInputs.length){
                  const extra=validateExam(await workflowChat("examiner",{...context,additionalInputs},attempt+2),catalog);
                  const matching=extra.cases.filter(c=>additionalInputs.some(x=>x.event===c.event &&
                    Object.keys(x.facts).length===Object.keys(c.facts).length &&
                    Object.entries(x.facts).every(([k,v])=>c.facts[k]===v)));
                  expectations=validateExam({cases:[...validateExam(expectations).cases,...matching]});
                }
              }
            }
            const verdict=verifyPortable(expectations,plan,evaluate);
            if(!adaptive || attempt!==1 || verdict.pass)return verdict;
            const exam=validateExam(expectations,catalog);
            const failures=verdict.results.filter(r=>!r.pass);
            if(failures.length!==1 || !/^case-\d+$/.test(failures[0].id))return verdict;
            const row=exam.cases[Number(failures[0].id.slice(5))];
            const route=plan.routes.find(r=>r.event===row.event);
            const [[field,value]=[]]=Object.entries(row.facts);
            if(!route || !field || Object.keys(row.facts).length!==1 || typeof value!=="number" ||
              !route.rules.some(r=>r.condition?.field===field && r.condition?.value===value))return verdict;
            const confirmed=await confirmBoundary(row.event,field,value,askAll,
              new Set([...catalog].filter(([,b])=>b.kind==="write").map(([name])=>name)));
            if(!confirmed)return verdict;
            // Keep an audit record of the original exam and staff correction.
            await recordDraft(root,product,{order:id,version:plan.version,attempt,
              disputedCase:row,staffDecision:confirmed});
            Object.assign(row,confirmed);
            expectations=exam;
            return verifyPortable(exam,plan,evaluate);
          }
          if (local) {
            expectations ??= await generateExam(evidence,ask,advisors.length?confirmCase:undefined);
            return verifyExpectations(expectations,evidence,plan,evaluate);
          }
          return examine(world!,plan,samples,evaluate);
        }),attempt);
      return {plan,release};
    }
    const {plan,release}=await candidate(1).catch(async err=>{
      if(portable && err instanceof DraftRejected)return candidate(2);
      if (!(err instanceof GateRejected)) throw err;
      if(local) return candidate(2);
      const previous=[...replies];
      for (const [i,q] of questions.entries()) {
        if(q.person.can_clarify) replies[i]=await interview(i,true);
      }
      if (previous.every((v,i)=>v===replies[i])) throw err;
      return candidate(2);
    });
    orders.update(id,{state:"deploying",stage:"activate",release});
    if (order.kind==="new_product") {
      await markBuildComplete(world,id,{version:plan.version,commitSha:release.commit_sha,repoUrl:release.repo_url});
    } else {
      await reportChangeLive(world,id,plan.version,release.commit_sha);
    }
    orders.update(base.order_id,{workflow:plan,release,state:"live",stage:"serving",note:"Serving "+plan.version});
    if (base!==order) orders.update(id,{state:"live",stage:"change_applied",note:"Activated "+plan.version});
  } catch (err) { fail(err instanceof Error ? err.message : "Build failed"); }
  finally {active.delete(product);}
}

export async function handleWorkflow(owner:OrderRecord,plan:Workflow,event:string,payload:unknown,
  store:IdempotencyStore, component:typeof callComponentTool=callComponentTool) {
  if(process.env.HARNESS_FACTORY_REHEARSAL==="1" && owner.stage==="contract_stub" &&
      plan.routes.length===0 && plan.version.startsWith("contract-stub-"))
    return {status:"handled" as const,summary:"Factory transport rehearsal only. No business effects."};
  let route=plan.routes.find(r=>r.event===event);
  const ref=route && plan.bindings?.[route.lookup]?.ref || "id";
  const primary=route?.args?.[route.lookup]?.[ref]?.slice(6)??ref;
  const expected=new Set(route?.args ? Object.values(route.args).flatMap(args=>Object.values(args))
    .filter(path=>path.startsWith("input.")).map(path=>path.slice(6)) : [ref]);
  const input=z.record(z.string(),z.string().min(1).max(160)).safeParse(payload);
  if (!route || !input.success || Object.keys(input.data).length!==expected.size ||
      [...expected].some(field=>!Object.hasOwn(input.data,field) || !input.data[field]?.trim()) || !owner.world?.appToken)
    return {status:"rejected" as const,summary:"Unsupported event or malformed reference"};
  const app={mcpUrl:owner.world.mcpUrl,factoryToken:owner.world.appToken};
  const id=input.data[primary]!;
  const keyFor=(kind:string)=>createHash("sha256").update(JSON.stringify([owner.run_id,owner.product_id,kind,id])).digest("hex");
  const key=keyFor(event);
  if(route.after){
    const parentKey=keyFor(route.after);
    const parent=store.peek<{continuation?:Workflow;steps:unknown[]}>("workflow-plan:"+parentKey);
    const frozen=parent?.continuation;
    if(!frozen || frozen.routes[0]?.event!==event ||
       !store.peek("workflow-step:"+(parent.steps.length===1?parentKey:parentKey+":"+(parent.steps.length-1))))
      throw Error("No completed deferred request for this event");
    plan=frozen;
    route=frozen.routes[0]!;
  }
  const source=route;
  // Persist the exact actions before the first write. Redelivery must not
  // recompute a different decision from facts changed by the first step.
  const locked=await store.getOrCompute("workflow-plan:"+key,async()=>{
    const rows=new Map<string,Record<string,unknown>>([["input",input.data]]);
    function resolve(path:string,limit:number){
      const [tool,field]=path.split(".");
      const row=rows.get(tool!);
      const value=row && Object.hasOwn(row,field!) ? row[field!] : undefined;
      if(typeof value!=="string" || !value.trim() || value.length>limit) throw Error("Missing or invalid mapped argument");
      return value;
    }
    const facts:Record<string,unknown>=Object.create(null);
    for(const name of [source.lookup,...source.additional??[]]){
      const arg=plan.bindings?.[name]?.ref??"id";
      const value=source.args ? resolve(source.args[name]![arg]!,160) : id;
      const row=z.record(z.string(),z.unknown()).parse(await component(app,name,{[arg]:value}));
      rows.set(name,row);
      if(name===source.lookup) for(const field of expected){
        if(field!==primary && (!Object.hasOwn(row,field) || row[field]!==input.data[field])) throw Error("Mismatched event references");
      }
      for(const [field,value] of Object.entries(row)){
        if(source.additional && !/^\w+$/.test(field)) continue;
        facts[source.additional?name+"."+field:field]=value;
      }
    }
    const rule=decide(plan,event,facts);
    const callback=rule.deferred && plan.routes.find(r=>r.after===event);
    return {version:plan.version,deferred:rule.deferred,inputs:input.data,
      ...(callback?{continuation:{...plan,routes:[callback,...plan.routes.filter(r=>r!==callback)]}}:{}),
      steps:[rule.action,...rule.next??[]].map(action=>{
        const binding=plan.bindings?.[action];
        const args=source.args && Object.fromEntries(Object.entries(source.args[action]!).map(([field,path])=>
          [field,resolve(path,field===binding?.ref?160:4096)]));
        return {action,binding,args};
      })};
  });
  if(locked.inputs && (Object.keys(locked.inputs).length!==expected.size ||
     [...expected].some(field=>locked.inputs[field]!==input.data[field])))
    return {status:"rejected" as const,summary:"Conflicting event references"};
  for(const [i,step] of locked.steps.entries()){
    const operation=i===0 ? key : key+":"+i;
    await store.getOrCompute("workflow-step:"+operation,async()=>{
      await component(app,step.action,{
        ...step.args??{[step.binding?.ref??"id"]:id},[step.binding?.key??"idempotency_key"]:operation
      });
      return true;
    });
  }
  return {status:locked.deferred?"deferred" as const:"handled" as const,
    summary:locked.steps.map(s=>s.action).join(", "),served_by_version:owner.product_id+"@"+locked.version};
}
