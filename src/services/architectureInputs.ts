import {createHash} from "node:crypto";
import {isAbsolute,relative,posix} from "node:path";
import {readLocalGit,type GitReadCancellation} from "./gitHistory";
import {buildWorkspaceExcludePatterns,buildExplicitFolderExcludePatterns,getDefaultTargetLanguages,getLanguageFromPath,getTargetExtensions,isCoverageArtifactPath} from "../scanner/scannerPolicy";
import type {WorkspaceFile} from "../types";
import {matchesGlob} from "node:path";
const OID=/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const MAX_FILES=1200,MAX_BYTES=32*1024*1024,MAX_BLOB=1024*1024;
type Folder={uri:{scheme:string;fsPath:string}};
export interface ArchitectureOptions {base?:string;head?:string;targetPaths?:readonly string[];targetLanguages?:string[];excludePatterns?:string[];coverageReportPaths?:string[]}
export interface ArchitectureSelection {state:"available"|"unavailable";base?:string;head?:string;reason?:string;prefix:string;scope:string[];extensions:string[];excludes:string[];coveragePaths:string[]}
interface TreeFile {path:string;oid:string;size:number;mode:string;language:string}
export interface ArchitectureSnapshot {id:string;files:WorkspaceFile[];blobs:Record<string,string>}
export interface ArchitectureInputs {selection:ArchitectureSelection;before?:ArchitectureSnapshot;after?:ArchitectureSnapshot;renames:{from:string;to:string;similarity:number}[];omitted:string[];reason?:string}
const safe=(p:string)=>!!p&&!p.startsWith("/")&&!p.includes("\\")&&!/[\u0000-\u001f\u007f\ufffd]/.test(p)&&!p.split("/").some(s=>!s||s==="."||s==="..");
export function architectureFingerprint(s:ArchitectureSelection|undefined):string|undefined{return s?createHash("sha256").update(JSON.stringify(s)).digest("hex"):undefined;}
export async function resolveArchitectureSelection(folder:Folder,options:ArchitectureOptions={},cancel?:GitReadCancellation):Promise<ArchitectureSelection|undefined>{
 if(folder.uri.scheme!=="file"||cancel?.isCancellationRequested)return;
 const cwd=folder.uri.fsPath;
 const scope:string[]=[];
 for(const t of options.targetPaths??[]){const p=relative(cwd,t).replace(/\\/g,"/");if(!p){scope.length=0;break;}if(!isAbsolute(p)&&safe(p))scope.push(p);}
 const selection:ArchitectureSelection={state:"unavailable",prefix:"",scope:[...new Set(scope)].sort(),extensions:getTargetExtensions(options.targetLanguages??getDefaultTargetLanguages()),excludes:options.targetPaths?.length?buildExplicitFolderExcludePatterns(options.excludePatterns):buildWorkspaceExcludePatterns(options.excludePatterns),coveragePaths:(options.coverageReportPaths??[]).map(p=>p.replace(/\\/g,"/")).sort()};
 if(options.targetPaths?.length&&!scope.length&&!options.targetPaths.some(t=>relative(cwd,t)===""))return {...selection,reason:"No valid workspace selection."};
 try{
  const info=(await readLocalGit(cwd,["rev-parse","--is-inside-work-tree","--show-prefix"],cancel)).replace(/\r?\n$/,"").split("\n");
  if(info[0]!=="true"||info.length!==2)return;
  selection.prefix=info[1];if(selection.prefix&&(!selection.prefix.endsWith("/")||!safe(selection.prefix.slice(0,-1))))return {...selection,reason:"Unsupported workspace path."};
 }catch{return;}
 async function resolve(ref:string):Promise<string>{
  // Refs (branch/tag/full hash or revision expression) are passed as one
  // literal argument after end-of-options. Only a full commit OID is reused.
  if(!ref||ref.length>250||/[\u0000-\u001f\u007f]/.test(ref)||ref.startsWith("-")||ref.includes(":/"))throw Error("Invalid Git revision");
  const result=(await readLocalGit(cwd,["rev-parse","--verify","--end-of-options",ref+"^{commit}"],cancel)).trim();
  if(!OID.test(result))throw Error("Unreadable commit");return result;
 }
 try{selection.head=await resolve(options.head?.trim()||"HEAD");}catch{return {...selection,reason:"Comparison target is not a locally readable commit."};}
 try{selection.base=await resolve(options.base?.trim()||selection.head+"^1");}catch{return {...selection,reason:"Comparison baseline is unavailable (first commit, shallow history, or unknown revision). Set a locally available baseline."};}
 return {...selection,state:"available"};
}
function inScope(path:string,s:ArchitectureSelection):boolean{
 if(!safe(path)||isCoverageArtifactPath(path)||s.coveragePaths.includes(path))return false;
 if(s.scope.length&&!s.scope.some(p=>path===p||path.startsWith(p+"/")))return false;
 if(!s.extensions.includes(posix.extname(path).slice(1).toLowerCase()))return false;
 return !s.excludes.some(pattern=>matchesGlob(path,pattern)||(!pattern.includes("/")&&matchesGlob(posix.basename(path),pattern)));
}
export function parseArchitectureTree(raw:string,s:ArchitectureSelection):TreeFile[]{
 const out:TreeFile[]=[];
 for(const r of raw.split("\0")){if(!r)continue;
  const m=/^(\d{6}) (blob|commit|tree) ([a-f0-9]+) +(-|\d+)\t([\s\S]+)$/.exec(r);
  if(!m||!OID.test(m[3]))throw Error("Invalid Git tree record");
  if(!m[5].startsWith(s.prefix))continue;
  const p=m[5].slice(s.prefix.length);if(!inScope(p,s))continue;
  const lang=getLanguageFromPath(p);if(!lang)continue;
  const size=m[4]==="-"?0:Number(m[4]);if(!Number.isSafeInteger(size)||size<0)throw Error("Invalid Git blob size");
  out.push({path:p,oid:m[3],size,mode:m[1],language:lang});
 }
 return out.sort((a,b)=>a.path.localeCompare(b.path));
}
function parseRenames(raw:string,s:ArchitectureSelection){
 const parts=raw.split("\0"),out:ArchitectureInputs["renames"]=[];
 for(let i=0;i<parts.length;){const status=parts[i++];if(!status)continue;
  if(!/^[ACDMRTUXB][0-9]*$/.test(status))throw Error("Invalid Git diff status");
  const a=parts[i++];if(a===undefined)throw Error("Incomplete Git diff");
  if(status[0]==="R"||status[0]==="C"){const b=parts[i++];if(b===undefined)throw Error("Incomplete Git rename");if(status[0]==="R"&&a.startsWith(s.prefix)&&b.startsWith(s.prefix)){const from=a.slice(s.prefix.length),to=b.slice(s.prefix.length);if(inScope(from,s)&&inScope(to,s))out.push({from,to,similarity:Number(status.slice(1))});}}
 }
 return out;
}
export async function readArchitectureInputs(folder:Folder,selection:ArchitectureSelection|undefined,cancel?:GitReadCancellation):Promise<ArchitectureInputs|undefined>{
 if(!selection)return;
 const result:ArchitectureInputs={selection,renames:[],omitted:[]};
 if(selection.state!=="available"||!selection.base||!selection.head)return result;
 const cwd=folder.uri.fsPath;
 try{
  const trees=await Promise.all([selection.base,selection.head].map(async id=>parseArchitectureTree(await readLocalGit(cwd,["ls-tree","-r","-z","-l","--full-tree",id],cancel),selection)));
  const all=trees.flat();
  if(trees.some(t=>t.length>MAX_FILES)||all.reduce((n,f)=>n+f.size,0)>MAX_BYTES){result.reason="Snapshot exceeds the 1,200 file / 32 MiB comparison limit. Select a smaller workspace folder.";return result;}
  // Exclude both revisions of paths that cannot be read as ordinary text.
  // Never mistake an excluded blob for a deleted source file.
  const omitted=new Set(all.filter(f=>!/^100(644|755)$/.test(f.mode)||f.size>MAX_BLOB).map(f=>f.path));
  const content=new Map<string,string|undefined>(),unique=[...new Map(all.filter(f=>!omitted.has(f.path)).map(f=>[f.oid,f])).values()];
  for(let i=0;i<unique.length;i+=8){
   if(cancel?.isCancellationRequested)throw Error("Cancelled");
   await Promise.all(unique.slice(i,i+8).map(async f=>{
    const raw=await readLocalGit(cwd,["cat-file","blob",f.oid],cancel);
    if(Buffer.byteLength(raw)!==f.size||raw.includes("\0")||raw.includes("\ufffd"))content.set(f.oid,undefined);
    else content.set(f.oid,raw);
   }));
  }
  for(const f of all)if(!content.has(f.oid)||content.get(f.oid)===undefined)omitted.add(f.path);
  const raw=await readLocalGit(cwd,["diff","--name-status","-z","--find-renames=50%","-l1000","--no-relative","--no-ext-diff","--no-textconv",selection.base,selection.head,"--"],cancel);
  result.renames=parseRenames(raw,selection);
  // If one side of a Git-detected rename was omitted, omit the other as well.
  for(const r of result.renames)if(omitted.has(r.from)||omitted.has(r.to)){omitted.add(r.from);omitted.add(r.to);}
  result.omitted=[...omitted].sort();
  result.renames=result.renames.filter(r=>!omitted.has(r.from)&&!omitted.has(r.to));
  const snapshot=(id:string,tree:TreeFile[]):ArchitectureSnapshot=>{
   const included=tree.filter(f=>!omitted.has(f.path));
   return {id,files:included.map(f=>({path:f.path,language:f.language,content:content.get(f.oid)!})),blobs:Object.fromEntries(included.map(f=>[f.path,f.oid]))};
  };
  result.before=snapshot(selection.base,trees[0]);result.after=snapshot(selection.head,trees[1]);
  return result;
 }catch{result.reason="Local Git snapshots could not be read within the resource limits.";return result;}
}
