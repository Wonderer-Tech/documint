import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,mkdirSync,writeFileSync,renameSync,rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { readGitHistory,gitHistoryFingerprint,parseGitHistory,selectGitHistory,HISTORY_LIMIT,type GitHistory } from "../src/services/gitHistory";
import { gitHistoryFragments,gitHistoryScript } from "../src/services/htmlGitHistory";
import { buildLocalDocumentationCacheKey } from "../src/services/localDocumentationCache";
import { generateHtmlTemplate } from "../src/services/htmlTemplate";

const workspace=(fsPath:string)=>({uri:{scheme:"file",fsPath}});
function withRepo(fn:(dir:string,git:(...args:string[])=>string)=>Promise<void>){
  return async()=>{
    const dir=mkdtempSync(join(tmpdir(),"documint-history-"));
    const env={...process.env,GIT_AUTHOR_NAME:"Alice",GIT_AUTHOR_EMAIL:"private@example.test",GIT_COMMITTER_NAME:"Alice",GIT_COMMITTER_EMAIL:"private@example.test",
      GIT_AUTHOR_DATE:"2025-01-01T12:00:00Z",GIT_COMMITTER_DATE:"2025-01-01T12:00:00Z"};
    const git=(...args:string[])=>execFileSync("git",args,{cwd:dir,env,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
    try{git("init","-b","main");git("config","commit.gpgsign","false");git("config","core.autocrlf","false");await fn(dir,git);}
    finally{rmSync(dir,{recursive:true,force:true});}
  };
}
test("real Git history preserves parent links, line counts, renames, binary changes and removed paths",withRepo(async(dir,git)=>{
  mkdirSync(join(dir,"src"));
  writeFileSync(join(dir,"src","old name.ts"),"one\ntwo\nthree\n");
  writeFileSync(join(dir,"outside.txt"),"not selected\n");
  git("add",".");git("commit","-m","root <script>not code</script>");
  const first=git("rev-parse","HEAD");
  renameSync(join(dir,"src","old name.ts"),join(dir,"src","new name.ts"));
  git("add","-A");git("commit","-m","rename");
  const renamed=git("rev-parse","HEAD");
  writeFileSync(join(dir,"src","new name.ts"),"one\ntwo\nthree\nfour\n");
  writeFileSync(join(dir,"binary.dat"),Buffer.from([0,1,2,3]));
  git("add",".");git("commit","-m","change");
  git("rm","outside.txt");git("commit","-m","remove");
  const model=(await readGitHistory(workspace(dir)))!;
  assert.equal(model.state,"available",model.reason);assert.equal(model.commits.length,4);
  const root=model.commits.find(c=>c.id===first)!;
  assert.equal(root.changes.find(f=>f.path==="src/old name.ts")?.additions,3);
  const rename=model.commits.find(c=>c.id===renamed)!;
  assert.deepEqual(rename.parents,[first]);assert.deepEqual(rename.changes,[{path:"src/new name.ts",previous:"src/old name.ts",status:"R100",additions:0,deletions:0}]);
  assert.equal(model.commits[0].changes[0].status,"D");assert.equal(model.commits[1].changes.find(f=>f.path==="binary.dat")?.binary,true);
  assert.equal(model.commits[1].changes.find(f=>f.path==="src/new name.ts")?.additions,1);
  assert.doesNotMatch(JSON.stringify(model),/private@example/);
  const sub=(await readGitHistory(workspace(join(dir,"src"))))!;
  assert.equal(sub.scoped,true);assert.equal(sub.commits.length,3);assert.ok(sub.commits.every(c=>c.changes.every(f=>!f.path.includes("/"))));
  const selected=(await readGitHistory(workspace(dir),["src/new name.ts"]))!;
  assert.equal(selected.commits.length,2);assert.ok(selected.commits.every(c=>c.changes.every(f=>f.path==="src/new name.ts")));
  assert.match(gitHistoryFragments(model,"nonce").script,/\\u003cscript>/);
  assert.doesNotMatch(gitHistoryFragments(model,"nonce").script,/<script>not code/);
}));
test("real Git merges preserve both parents without duplicate diff counting and HEAD-only changes invalidate output cache",withRepo(async(dir,git)=>{
  writeFileSync(join(dir,"a.ts"),"a\n");git("add",".");git("commit","-m","root");
  const before=(await readGitHistory(workspace(dir)))!;
  git("checkout","-b","topic");writeFileSync(join(dir,"b.ts"),"b\n");git("add",".");git("commit","-m","topic");
  git("checkout","main");git("commit","--allow-empty","-m","empty main");git("merge","--no-ff","topic","-m","merge");
  const after=(await readGitHistory(workspace(dir)))!;
  assert.equal(after.state,"available",after.reason);assert.equal(after.commits.length,4);
  assert.equal(after.commits[0].parents.length,2);assert.equal(after.commits[0].changes.length,0);
  assert.ok(after.commits.some(c=>c.subject==="topic"&&c.changes[0].path==="b.ts"));
  assert.notEqual(gitHistoryFingerprint(before),gitHistoryFingerprint(after));
  assert.notEqual(buildLocalDocumentationCacheKey("p",[],{gitHistory:gitHistoryFingerprint(before)}),buildLocalDocumentationCacheKey("p",[],{gitHistory:gitHistoryFingerprint(after)}));
  assert.equal(gitHistoryFingerprint(after),gitHistoryFingerprint(await readGitHistory(workspace(dir))));
}));
test("empty repo, cancellation, non-file workspace, native repo paths and no history errors degrade safely",withRepo(async(dir,git)=>{
  const empty=await readGitHistory(workspace(dir));assert.equal(empty?.state,"empty");
  assert.equal(await readGitHistory(workspace(dir),undefined,{isCancellationRequested:true}),undefined);
  assert.equal(await readGitHistory({uri:{scheme:"vscode-remote",fsPath:dir}}),undefined);
  writeFileSync(join(dir,"a.ts"),"x\n");git("add",".");git("commit","-m","root");
  // A configured external diff is not invoked.
  git("config","diff.external","nonexistent-documint-diff");
  const model=await readGitHistory(workspace(dir));assert.equal(model?.state,"available");
}));
test("NUL parser retains unusual file names, validates headers and does not confuse marker filenames with commit metadata",()=>{
  const id="a".repeat(40),p="DM-HISTORY-COMMIT",file="space\tline\n.ts";
  const raw=["",p,id,"","2025-01-01T00:00:00Z","A","subject","","\n:000000 100644 0000000 1111111 A",p,":000000 100644 0000000 1111111 A",file,"3\t0\t"+p,"1\t0\t"+file,""].join("\0");
  const [c]=parseGitHistory(raw);
  assert.equal(c.changes[0].path,p);assert.equal(c.changes[1].path,file);assert.equal(c.changes[1].additions,1);
  assert.throws(()=>parseGitHistory(raw.replace(id,"broken")));
  assert.throws(()=>parseGitHistory("invalid"));
  const scoped=selectGitHistory([{...c,changes:[{path:"folder/new.ts",previous:"elsewhere/old.ts",status:"R100",additions:1,deletions:1}]}],"folder/");
  assert.deepEqual(scoped.commits[0].changes,[{path:"new.ts",status:"A"}]);
});
test("history scope and resource limits retain bounded records and explicitly disclose omission",()=>{
  const c={id:"a".repeat(40),parents:[],date:"2025-01-01T00:00:00Z",author:"A",subject:"many",changes:Array.from({length:20005},(_,i)=>({path:"f"+i,status:"A"}))};
  const model=selectGitHistory([c],"");assert.equal(model.commits[0].changes.length,20000);assert.equal(model.omittedChanges,5);
  assert.equal(HISTORY_LIMIT,250);
});
test("offline Git UI renders actual parent edges, filters, pages, file rename linkage and parent navigation",()=>{
  const ids=Array.from({length:23},(_,i)=>i.toString(16).padStart(40,"0"));
  const model:GitHistory={state:"available",shallow:false,scoped:false,truncated:false,omittedChanges:0,inspected:23,head:ids[0],
    commits:ids.map((id,i)=>({id,parents:i===0?[ids[1],ids[2]]:i===1?[ids[3]]:[],date:i===0?"2025-02-01T00:00:00Z":"2025-01-01T00:00:00Z",author:i===0?"Alice":"Bob",subject:"commit "+i,
      changes:i===0?[{path:"new.ts",previous:"old.ts",status:"R100",additions:0,deletions:0}]:[{path:i===1?"old.ts":"other.ts",status:"M",additions:1,deletions:0}]}))};
  const fragments=gitHistoryFragments(model,"nonce");
  const html=generateHtmlTemplate({title:"History",tocHtml:"",contentHtml:"",projectName:"Fixture",fileCount:1,generationDate:"2025-01-01",externalAssets:false,flows:{charts:[],layouts:[],partial:false,history:model}});
  assert.match(html,/id="dm-git"/);assert.match(html,/id="gh-data"/);assert.doesNotMatch(html,/id="df-data"/);
  class El{
    children:El[]=[];textContent="";value="";checked=false;disabled=false;hidden=false;attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;
    appendChild(e:El){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}
  }
  const controls=new Map<string,El>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new El());return controls.get(k)!;};
  const root={querySelector:(s:string)=>get(s.match(/data-gh="([^"]+)"/)![1])};
  const json=/id="gh-data">(.+?)<\/script>/.exec(fragments.script)![1];
  const document={getElementById:(id:string)=>id==="dm-git"?root:{textContent:json},createElement:()=>new El(),createElementNS:()=>new El()};
  runInNewContext(gitHistoryScript,{document});
  assert.equal(get("list").children.length,20);assert.equal(get("scene").children.length,23);
  get("next").onclick!();assert.equal(get("list").children.length,3);
  get("path").value="new.ts";get("path").onchange!();assert.equal(get("list").children.length,1);
  get("follow").checked=true;get("follow").onchange!();assert.equal(get("list").children.length,2);
  get("author").value="Alice";get("author").onchange!();assert.equal(get("list").children.length,1);
  const all=(e:El):El[]=>[e,...e.children.flatMap(all)];
  const parent=all(get("detail")).find(e=>e.textContent===ids[1].slice(0,10)&&e.onclick);
  assert.ok(parent);parent.onclick!();assert.ok(all(get("detail")).some(e=>e.textContent==="commit 1"));
});
