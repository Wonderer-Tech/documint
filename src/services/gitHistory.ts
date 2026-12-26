import { execFile } from "node:child_process";
import { devNull } from "node:os";
import { createHash } from "node:crypto";

export const HISTORY_LIMIT = 250;
const CHANGE_LIMIT = 20_000;
const MARKER = "DM-HISTORY-COMMIT";
export interface GitChange {
  path: string; previous?: string; status: string;
  additions?: number; deletions?: number; binary?: boolean;
}
export interface GitCommit {
  id: string; parents: string[]; date: string; author: string; subject: string; changes: GitChange[];
}
export interface GitHistory {
  state: "available" | "empty" | "unavailable";
  head?: string; shallow: boolean; scoped: boolean; truncated: boolean;
  omittedChanges: number; inspected: number; commits: GitCommit[];
  reason?: string;
}
const oid = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const status = /^[ACDMRTUXB][0-9]*$/;
function plain(value:string, max:number):string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g," ").slice(0,max);
}
function validPath(path:string):boolean {
  return !!path && !path.startsWith("/") && !path.split("/").some(s=>!s||s==="."||s==="..") && !path.includes("\ufffd");
}
function key(path:string,previous?:string){return JSON.stringify([path,previous??null]);}

/** NUL-delimited raw/numstat records. Filenames are never split on whitespace. */
export function parseGitHistory(raw:string):GitCommit[] {
  const parts=raw.split("\0"), commits:GitCommit[]=[];
  let current:GitCommit|undefined, changes=new Map<string,GitChange>();
  for(let i=0;i<parts.length;){
    const token=parts[i++].replace(/^\n+/,"");
    if(!token)continue;
    if(token===MARKER){
      const [id,parents,date,author,subject]=parts.slice(i,i+5);i+=5;
      if(!oid.test(id??"")||!date||!Number.isFinite(Date.parse(date))||subject===undefined)throw Error("Invalid git history header");
      const parentIds=parents?parents.split(" "):[];
      if(!parentIds.every(p=>oid.test(p)))throw Error("Invalid parent ID");
      current={id,parents:parentIds,date:new Date(date).toISOString(),author:plain(author,120)||"Unknown author",subject:plain(subject,300),changes:[]};
      commits.push(current);changes=new Map();continue;
    }
    if(!current)throw Error("Missing git history header");
    if(token.startsWith(":")){
      const s=token.slice(token.lastIndexOf(" ")+1);
      if(!status.test(s))throw Error("Invalid raw status");
      const first=parts[i++],rename=s[0]==="R"||s[0]==="C";
      const path=rename?parts[i++]:first,previous=rename?first:undefined;
      if(path===undefined||first===undefined)throw Error("Incomplete raw record");
      if(!validPath(path)||previous!==undefined&&!validPath(previous))continue;
      const change:GitChange={path,previous,status:s};
      current.changes.push(change);changes.set(key(path,previous),change);continue;
    }
    const match=/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
    if(!match)throw Error("Unexpected git history record");
    const rename=match[3]==="",previous=rename?parts[i++]:undefined,path=rename?parts[i++]:match[3];
    if(path===undefined)throw Error("Incomplete numstat record");
    const change=changes.get(key(path,previous));
    if(!change)continue;
    if(match[1]==="-"||match[2]==="-")change.binary=true;
    else {
      const a=Number(match[1]),d=Number(match[2]);
      if(Number.isSafeInteger(a)&&Number.isSafeInteger(d)){change.additions=a;change.deletions=d;}
    }
  }
  return commits;
}

export function selectGitHistory(commits:GitCommit[],prefix:string,paths?:readonly string[]):{commits:GitCommit[];omittedChanges:number}{
  const wanted=paths?new Set(paths):undefined;
  const scoped=!!prefix||!!wanted;
  const result:GitCommit[]=[];let stored=0,omittedChanges=0;
  function relative(path:string|undefined) {
    if(!path||!path.startsWith(prefix))return;
    const name=path.slice(prefix.length);
    return validPath(name)?name:undefined;
  }
  // HEAD-reachable, newest topological order. Scope matching is exact; explicit
  // renames that touch the selection are retained, not inferred from names.
  for(const commit of commits){
    const changes:GitChange[]=[];let matched=false;
    for(const change of commit.changes){
      const path=relative(change.path),previous=relative(change.previous);
      const include=(p:string|undefined)=>p!==undefined&&(!wanted||wanted.has(p));
      if(!include(path)&&!include(previous))continue;
      matched=true;
      if(stored>=CHANGE_LIMIT){omittedChanges++;continue;}
      stored++;
      if(!path&&previous)changes.push({path:previous,status:"D"});
      else if(path&&change.previous&&!previous)changes.push({path,status:"A"});
      else if(path)changes.push({...change,path,previous});
    }
    if(!scoped||matched)result.push({...commit,changes});
  }
  return {commits:result,omittedChanges};
}

export type GitReadCancellation={isCancellationRequested:boolean;onCancellationRequested?:(callback:()=>void)=>{dispose():void}};
export function readLocalGit(cwd:string,args:string[],cancel?:GitReadCancellation):Promise<string>{
  return new Promise((resolve,reject)=>{
    if(cancel?.isCancellationRequested){reject(Error("Cancelled"));return;}
    // Ignore inherited Git overrides. No shell, pager, external diff, hooks,
    // credentials, transport or lazy-fetch is needed for a local history read.
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith("GIT_")));
    Object.assign(env,{GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:devNull,GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0",
      GIT_NO_LAZY_FETCH:"1",GIT_NO_REPLACE_OBJECTS:"1",GIT_ALLOW_PROTOCOL:"",LC_ALL:"C"});
    let subscription:{dispose():void}|undefined;
    const child=execFile("git",["--no-pager","--no-replace-objects","-c","protocol.allow=never",...args],{
      cwd,env,encoding:"utf8",timeout:15_000,maxBuffer:32*1024*1024,windowsHide:true,
    },(error,stdout)=>{subscription?.dispose();if(error)reject(error);else resolve(stdout);});
    subscription=cancel?.onCancellationRequested?.(()=>child.kill());
    if(cancel?.isCancellationRequested)child.kill();
  });
}

export async function readGitHistory(workspace:{uri:{scheme:string;fsPath:string}},paths?:readonly string[],cancel?:GitReadCancellation):Promise<GitHistory|undefined>{
  if(workspace.uri.scheme!=="file"||cancel?.isCancellationRequested)return;
  const cwd=workspace.uri.fsPath;
  let prefix:string,shallow=false;
  try{
    // show-prefix is repo-relative even when the opened workspace is a subfolder.
    const info=await readLocalGit(cwd,["rev-parse","--is-inside-work-tree","--show-prefix","--is-shallow-repository"],cancel);
    const lines=info.replace(/\r?\n$/,"").split("\n");
    if(lines[0]!=="true"||lines.length!==3||!["true","false"].includes(lines[2]))return;
    prefix=lines[1];shallow=lines[2]==="true";
    if(prefix&&(!prefix.endsWith("/")||!validPath(prefix.slice(0,-1))))return;
  }catch{return;}
  const base={shallow,scoped:!!prefix||!!paths,truncated:false,omittedChanges:0,inspected:0,commits:[]};
  let head:string;
  try{head=(await readLocalGit(cwd,["rev-parse","--verify","HEAD"],cancel)).trim();}
  catch{return cancel?.isCancellationRequested?undefined:{...base,state:"empty",reason:"No readable HEAD commit."};}
  if(!oid.test(head))return {...base,state:"unavailable",reason:"Invalid HEAD object."};
  try{
    const output=await readLocalGit(cwd,["log","--topo-order","--max-count="+(HISTORY_LIMIT+1),
      "--format=%x00"+MARKER+"%x00%H%x00%P%x00%aI%x00%an%x00%s%x00",
      "--raw","--numstat","-z","--no-abbrev","--no-color","--no-decorate","--no-notes","--no-show-signature",
      "--root","--no-relative","--no-ext-diff","--no-textconv","--no-diff-merges","--no-use-mailmap","--find-renames=50%","-l1000",
      head,"--"],cancel);
    const parsed=parseGitHistory(output);
    const inspected=Math.min(parsed.length,HISTORY_LIMIT);
    const selected=selectGitHistory(parsed.slice(0,HISTORY_LIMIT),prefix,paths);
    return {...base,...selected,state:"available",head,inspected,truncated:parsed.length>HISTORY_LIMIT||selected.omittedChanges>0};
  }catch{
    return cancel?.isCancellationRequested?undefined:{...base,state:"unavailable",head,reason:"Local history could not be read within the resource limits."};
  }
}
export function gitHistoryFingerprint(history:GitHistory|undefined):string|undefined{
  return history?createHash("sha256").update(JSON.stringify(history)).digest("hex"):undefined;
}
