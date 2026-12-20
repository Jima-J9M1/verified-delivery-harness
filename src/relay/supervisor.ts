import { fork } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

// Compose restarts an exited container, but an unhealthy container can remain
// alive forever. Monitor the worker from a separate event loop.
process.umask(0o077);
const key=readFileSync("/run/secrets/relay_key","utf8").trim();
if(!/^swrelay\.v1\.\S+$/.test(key))throw Error("Invalid relay key file");
const worker=fork(new URL("../index.js",import.meta.url),[],{
  env:{...process.env,SIMHOURS_RELAY_KEY:key}
});
let last=performance.now(), stopping=false;
worker.on("message",message=>{
  if(message!=="relay-ok")return;
  last=performance.now();
  writeFileSync("/tmp/relay-ok","ok");
});
worker.on("exit",()=>process.exit(stopping?0:1));
for(const signal of ["SIGINT","SIGTERM"] as const)process.on(signal,()=>{
  stopping=true;
  worker.kill(signal);
});
setInterval(()=>{
  if(!stopping && performance.now()-last>120_000){
    console.error("No successful relay polls for two minutes. Restarting worker.");
    worker.kill("SIGKILL");
  }
},5000);
