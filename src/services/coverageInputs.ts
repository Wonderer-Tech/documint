import * as vscode from "vscode";
import {relative,isAbsolute} from "node:path";
import {realpath} from "node:fs/promises";
import type {WorkspaceFile} from "../types";
import type {CoverageInputs} from "./coverageReport";
import {MAX_COVERAGE_REPORT_BYTES} from "./coverageParsers";
import {isCoverageArtifactPath} from "../scanner/scannerPolicy";
const MAX_REPORTS=24,MAX_TOTAL=32*1024*1024;
const safe=(p:string)=>!!p&&!isAbsolute(p)&&!p.includes("\\")&&!p.includes(":")&&!p.split("/").some(s=>!s||s==="."||s==="..")&&!/[\u0000-\u001f]/.test(p);
export async function readCoverageInputs(folder:vscode.WorkspaceFolder,files:WorkspaceFile[],options:{reportPaths?:string[];sourceRoots?:string[]}={},cancel?:vscode.CancellationToken):Promise<CoverageInputs>{
  const result:CoverageInputs={root:folder.uri.fsPath,reports:[],sourceRoots:[...options.sourceRoots??[]],sourceMtimes:Object.create(null),issues:[]};
  const issue=(path:string,reason:string)=>result.issues!.push({path,reason});
  const root=folder.uri;let nativeRoot:string|undefined;
  if(root.scheme==="file")try{nativeRoot=await realpath(root.fsPath);}catch{issue("<workspace>","Workspace path could not be verified.");return result;}
  async function checked(p:string,limit:number){
    if(!safe(p))throw Error("Unsafe report path");
    const uri=vscode.Uri.joinPath(root,...p.split("/"));
    if(nativeRoot){const resolved=relative(nativeRoot,await realpath(uri.fsPath));if(!resolved||isAbsolute(resolved)||resolved===".."||resolved.startsWith("../")||resolved.startsWith("..\\"))throw Error("Report outside workspace");}
    else for(let i=1;i<p.split("/").length;i++){const s=await vscode.workspace.fs.stat(vscode.Uri.joinPath(root,...p.split("/").slice(0,i)));if(s.type&vscode.FileType.SymbolicLink)throw Error("Linked report directory");}
    const stat=await vscode.workspace.fs.stat(uri);
    if(!(stat.type&vscode.FileType.File)||stat.type&vscode.FileType.SymbolicLink||stat.size>limit)throw Error("Report unavailable or too large");
    const bytes=await vscode.workspace.fs.readFile(uri);
    if(bytes.length>limit)throw Error("Report exceeds size limit");
    return {content:Buffer.from(bytes).toString("utf8"),mtime:stat.mtime,size:bytes.length};
  }
  let paths:string[]=[];
  if(options.reportPaths?.length){for(const raw of options.reportPaths){const p=raw.replace(/\\/g,"/");if(safe(p))paths.push(p);else issue("<configured report>","Only workspace-relative report paths are allowed.");}}
  else try{
    const uris=await vscode.workspace.findFiles(new vscode.RelativePattern(folder,"**/{lcov.info,*.lcov,coverage-final.json,coverage.json,coverage.xml,*cobertura*.xml,jacoco.xml,coverage.out,cover.out,*.coverprofile}"),"{**/node_modules/**,**/.git/**,**/vendor/**,**/documint/**}",MAX_REPORTS+1,cancel);
    paths=uris.map(u=>relative(root.fsPath,u.fsPath).replace(/\\/g,"/")).filter(p=>safe(p)&&isCoverageArtifactPath(p));
  }catch{issue("<discovery>","Coverage discovery unavailable.");}
  paths=[...new Set(paths)].sort();if(paths.length>MAX_REPORTS)result.truncated=true;
  let remaining=MAX_TOTAL;
  for(const p of paths.slice(0,MAX_REPORTS)){
    if(cancel?.isCancellationRequested){result.truncated=true;break;}
    try{const r=await checked(p,Math.min(remaining,MAX_COVERAGE_REPORT_BYTES));result.reports.push({path:p,content:r.content,mtime:r.mtime});remaining-=r.size;}
    catch{issue(p,"Report unavailable, linked outside workspace, or exceeds size limit.");}
  }
  if(result.reports.length){
    try{const mod=await checked("go.mod",128*1024);const m=/^module\s+([^\s]+)\s*$/m.exec(mod.content);if(m)result.sourceRoots!.push(m[1]);}catch{/* optional module */}
    for(let i=0;i<Math.min(files.length,10000);i+=32){
      if(cancel?.isCancellationRequested){result.truncated=true;break;}
      await Promise.all(files.slice(i,i+32).map(async f=>{const p=f.path.replace(/\\/g,"/");if(!safe(p))return;try{const s=await vscode.workspace.fs.stat(vscode.Uri.joinPath(root,...p.split("/")));result.sourceMtimes![p]=s.mtime;}catch{/* unknown freshness */}}));
    }
    if(files.length>10000)result.truncated=true;
  }
  return result;
}
