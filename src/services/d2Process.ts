import {fork} from "node:child_process";
import type {D2} from "@d2lang/d2";

// The extension host can intercept worker_threads. Give Go its own Node
// event loop and only send numeric topology strings over private IPC.
export function startD2(script:string): Pick<D2,"compile"|"dispose"> {
  const child=fork(script,[],{execArgv:[],env:{...process.env,ELECTRON_RUN_AS_NODE:"1",NODE_OPTIONS:"",VSCODE_INSPECTOR_OPTIONS:""},
    stdio:["ignore","ignore","pipe","ipc"]});
  type Result=Awaited<ReturnType<D2["compile"]>>;
  let ready=false, closed=false, stderr="";
  let pending:{source:string;resolve:(result:Result)=>void;reject:(error:Error)=>void}|undefined;
  child.stderr?.on("data",chunk=>{stderr=(stderr+String(chunk)).slice(-300);});
  function fail(error:Error){
    closed=true;
    pending?.reject(error);
    pending=undefined;
  }
  child.once("error",fail);
  child.once("exit",code=>fail(Error("D2 process exited "+code+" "+stderr)));
  function send(){
    if(ready && pending)child.send({source:pending.source}, error=>{if(error)fail(error);});
  }
  child.on("message",(data:{ready?:boolean;error?:string;diagram?:Result["diagram"]})=>{
    if(data.ready){ready=true;send();return;}
    if(data.error){fail(Error(data.error));return;}
    if(data.diagram){pending?.resolve(data as Result);pending=undefined;}
  });
  return {
    compile(source){
      if(typeof source!=="string"||pending||closed)return Promise.reject(Error("Invalid D2 process state"));
      return new Promise<Result>((resolve,reject)=>{pending={source,resolve,reject};send();});
    },
    async dispose(){
      fail(Error("D2 process closed"));
      if(child.connected)child.disconnect();
      if(child.exitCode===null)child.kill();
    }
  };
}
