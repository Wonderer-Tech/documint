import {posix} from "node:path";
import {createHash} from "node:crypto";
import type {ProjectAnalysis} from "../analyzer/sourceAnalyzer";
import type {WorkspaceFile} from "../types";
import {parseCoverageArtifact,type CoverageCounts,type CoverageFormat,type CoveragePoint,type RawFileCoverage} from "./coverageParsers";
import type {Flow} from "../analyzer/sourceFlows";
export interface CoverageArtifact {path:string;content:string;mtime?:number}
export interface CoverageInputs {root?:string;reports:CoverageArtifact[];sourceRoots?:string[];sourceMtimes?:Record<string,number>;issues?:{path:string;reason:string}[];truncated?:boolean}
export type CoverageState="covered"|"partial"|"uncovered"|"unknown"|"stale"|"incompatible";
export interface CoverageRoutine {name:string;line:number;endLine?:number;column?:number;metric:CoverageCounts;state:CoverageState}
export interface CoverageFile {path:string;language:string;state:CoverageState;unit?:"line"|"block";metric:CoverageCounts;branches?:CoverageCounts;functions?:CoverageCounts;statements?:CoverageCounts;points:CoveragePoint[];omittedPoints:number;routines:CoverageRoutine[];omittedRoutines:number;reports:string[];reason?:string}
export interface CoverageView {id:string;label:string;files:CoverageFile[];summary:{line:CoverageCounts;block:CoverageCounts;statements:CoverageCounts;branches:CoverageCounts;functions:CoverageCounts;measured:number;branchFiles:number;functionFiles:number;unknown:number;stale:number;incompatible:number}}
export interface CoverageReport {views:CoverageView[];artifacts:{path:string;format?:CoverageFormat;state:"parsed"|"unavailable";mapped:number;unmatched:number;ambiguous:number;reason?:string}[];truncated:boolean}
const MAX_FILE_POINTS=4000,MAX_VIEW_POINTS=40000,MAX_COVERAGE_CHARTS=160;
const empty=():CoverageCounts=>({hit:0,total:0});
const sum=(a:CoverageCounts,b:CoverageCounts|undefined)=>{if(b){a.hit+=b.hit;a.total+=b.total;}};
const norm=(s:string)=>s.replace(/\\/g,"/").replace(/^\.\//,"");
const abs=(s:string)=>s.startsWith("/")||/^[A-Za-z]:\//.test(s);
const safeRel=(s:string)=>!!s&&!abs(s)&&!s.split("/").some(p=>!p||p==="."||p==="..")&&!/[\u0000-\u001f\u007f\ufffd]/.test(s);
function cleaned(s:string):string|undefined{
  s=norm(s);if(!s||s.includes("\0")||s.split("/").includes("..")||/^[a-z]+:\/\//i.test(s))return;
  const p=posix.normalize(s).replace(/\/$/,"");return p==="."?"":p;
}
function pathResolver(paths:Set<string>,root:string|undefined,sourceRoots:string[]){
  const base=root&&cleaned(root),prefixes=sourceRoots.map(cleaned).filter((s):s is string=>!!s);
  return (raw:RawFileCoverage,artifact:string,format:CoverageFormat):{path?:string;ambiguous?:boolean}=>{
    const p=cleaned(raw.path);if(!p)return {};
    const candidates=new Set<string>();
    const add=(value:string)=>{const v=cleaned(value);if(v&&safeRel(v)&&paths.has(v))candidates.add(v);};
    const strip=(value:string,prefix:string)=>{if(value.startsWith(prefix+"/"))add(value.slice(prefix.length+1));};
    if(!abs(p))add(p);
    if(base)strip(p,base);
    for(const prefix of prefixes){strip(p,prefix);if(!abs(prefix)&&!abs(p))add(prefix+"/"+p);}
    for(const r of raw.roots??[]){
      const prefix=cleaned(r);if(prefix===undefined)continue;
      if(abs(prefix)&&base&&(prefix===base||prefix.startsWith(base+"/"))&&!abs(p))add((prefix===base?"":prefix.slice(base.length+1)+"/")+p);
      if(!abs(prefix)&&!abs(p))add((prefix?prefix+"/":"")+p);
      for(const supplied of prefixes)if(prefix===supplied||prefix.startsWith(supplied+"/")){
        const tail=prefix.slice(supplied.length).replace(/^\//,"");if(!abs(p))add((tail?tail+"/":"")+p);
      }
    }
    // Package-local reports commonly live in <package>/coverage/.
    const parent=posix.dirname(artifact),dir=posix.basename(parent);
    if(["coverage","test-results","reports"].includes(dir)&&!abs(p)){
      const prefix=posix.dirname(parent);if(prefix!==".")add(prefix+"/"+p);
    }
    // JaCoCo sourcefile names are package-relative. Match only conventional
    // Java/Kotlin/Scala source roots and only when the result is unique.
    if(format==="jacoco"&&!abs(p))for(const candidate of paths)
      if(["java","kotlin","scala"].some(language=>["main","test"].some(kind=>candidate===`src/${kind}/${language}/${p}`||candidate.endsWith(`/src/${kind}/${language}/${p}`))))candidates.add(candidate);
    return candidates.size===1?{path:[...candidates][0]}:candidates.size>1?{ambiguous:true}:{};
  };
}
export function coverageFingerprint(input:CoverageInputs|undefined):string|undefined{
  if(!input)return;
  const hash=createHash("sha256");
  hash.update(JSON.stringify([input.root??"",input.sourceRoots??[],input.truncated??false,input.issues??[],Object.entries(input.sourceMtimes??{}).sort()]));
  for(const a of [...input.reports].sort((a,b)=>a.path.localeCompare(b.path)))hash.update(JSON.stringify([a.path,a.mtime??null,a.content]));
  return hash.digest("hex");
}
interface Mapped {unit:"line"|"block";points:CoveragePoint[];branches?:CoverageCounts;functions?:CoverageCounts;reports:string[];state?:"stale"|"incompatible";reason?:string}
const pointKey=(p:CoveragePoint)=>JSON.stringify([p.line,p.column??0,p.endLine??0,p.endColumn??0]);
function merge(values:Mapped[]):Mapped{
  const valid=values.filter(v=>!v.state);
  const reports=[...new Set(values.flatMap(v=>v.reports))].sort();
  if(!valid.length)return {...values[0],reports};
  // Never combine Go block starts with instrumented lines. Prefer line
  // data in the combined view; native block reports are independently shown.
  const chosen=valid.some(v=>v.unit==="line")?valid.filter(v=>v.unit==="line"):valid;
  const map=new Map<string,CoveragePoint>();let incompatible=false;
  for(const v of chosen)for(const p of v.points){
    const key=pointKey(p),old=map.get(key);
    if(old&&old.statements!==p.statements){incompatible=true;continue;}
    map.set(key,{...p,hits:Math.max(old?.hits??0,p.hits)});
  }
  if(incompatible)return {unit:chosen[0].unit,points:[],reports,state:"incompatible",reason:"Conflicting statement counts for identical measured blocks."};
  return {unit:chosen[0].unit,points:[...map.values()].sort((a,b)=>a.line-b.line||(a.column??0)-(b.column??0)),reports,
    ...(chosen.length===1?{branches:chosen[0].branches,functions:chosen[0].functions}:{}),
    ...((values.length!==chosen.length||chosen.length>1)?{reason:"Combined measured-site union; branch/function counters are not combined across records. Stale/incompatible records and mixed block units are excluded."}:{})};
}
const state=(m:CoverageCounts):CoverageState=>m.total===0?"unknown":m.hit===0?"uncovered":m.hit===m.total?"covered":"partial";
function makeView(id:string,label:string,project:ProjectAnalysis,mapped:Map<string,Mapped>):CoverageView{
  const summary:CoverageView["summary"]={line:empty(),block:empty(),statements:empty(),branches:empty(),functions:empty(),measured:0,branchFiles:0,functionFiles:0,unknown:0,stale:0,incompatible:0};
  let pointBudget=MAX_VIEW_POINTS;
  const files=project.files.map(f=>{
    const path=norm(f.path),m=mapped.get(path),points=m&&!m.state?m.points:[],metric={hit:points.filter(p=>p.hits>0).length,total:points.length};
    const status=m?.state??state(metric),routines:CoverageRoutine[]=[];
    const prefix=[0];for(const p of points)prefix.push(prefix[prefix.length-1]+(p.hits>0?1:0));
    function lower(line:number){let a=0,b=points.length;while(a<b){const i=(a+b)>>1;if(points[i].line<line)a=i+1;else b=i;}return a;}
    const ranges=f.complexity?.routines.filter(r=>r.kind==="routine")??[];
    for(const r of ranges){
      const a=lower(r.line),b=lower(r.endLine+1),c={hit:prefix[b]-prefix[a],total:b-a};
      routines.push({name:r.name,line:r.line,endLine:r.endLine,column:r.column,metric:c,state:m?.state??state(c)});
    }
    // A declaration start without a parsed end is not enough to infer coverage.
    if(!ranges.length)for(const s of f.symbols.filter(s=>s.kind==="method"||s.kind==="function").slice(0,500))
      routines.push({name:s.name,line:s.line,metric:empty(),state:m?.state??"unknown"});
    routines.sort((a,b)=>a.line-b.line||(a.column??0)-(b.column??0)||a.name.localeCompare(b.name));
    const statements=m?.unit==="block"&&!m.state?points.reduce((s,p)=>({hit:s.hit+(p.hits>0?p.statements??0:0),total:s.total+(p.statements??0)}),empty()):undefined;
    if(status==="stale")summary.stale++;
    else if(status==="incompatible")summary.incompatible++;
    else if(status==="unknown")summary.unknown++;
    else {summary.measured++;sum(summary[m!.unit],metric);sum(summary.statements,statements);}
    if(m&&!m.state){if(m.branches){summary.branchFiles++;sum(summary.branches,m.branches);}if(m.functions){summary.functionFiles++;sum(summary.functions,m.functions);}}
    const retained=points.slice(0,Math.min(MAX_FILE_POINTS,pointBudget));pointBudget-=retained.length;
    return {path:f.path,language:f.language,state:status,unit:m?.unit,metric,branches:m&&!m.state?m.branches:undefined,functions:m&&!m.state?m.functions:undefined,statements,
      points:retained,omittedPoints:points.length-retained.length,routines,omittedRoutines:f.complexity?.omitted??0,reports:m?.reports??[],
      reason:m?.reason??(!m?"No matched coverage record for this source file.":metric.total===0?"Report contains no measured sites for this file.":undefined)};
  });
  return {id,label,files,summary};
}
export async function buildCoverageReport(project:ProjectAnalysis,files:WorkspaceFile[],input?:CoverageInputs,cancelled=()=>false):Promise<CoverageReport>{
  const report:CoverageReport={views:[],artifacts:[],truncated:!!input?.truncated};
  const sourceIndex=new Map(files.map(f=>[norm(f.path),f.content.split(/\r?\n/).length]));
  const paths=new Set(project.files.map(f=>norm(f.path)));
  const resolve=pathResolver(paths,input?.root,input?.sourceRoots??[]);
  const combined=new Map<string,Mapped[]>();
  for(const issue of input?.issues??[])report.artifacts.push({path:issue.path,state:"unavailable",mapped:0,unmatched:0,ambiguous:0,reason:issue.reason});
  for(const artifact of [...input?.reports??[]].sort((a,b)=>a.path.localeCompare(b.path))){
    if(cancelled()){report.truncated=true;break;}
    try{
      const parsed=await parseCoverageArtifact(artifact.path,artifact.content);
      const grouped=new Map<string,Mapped[]>();let unmatched=0,ambiguous=0;
      for(const raw of parsed.files){
        const resolved=resolve(raw,artifact.path,parsed.format);
        if(!resolved.path){if(resolved.ambiguous)ambiguous++;else unmatched++;continue;}
        const path=resolved.path,max=sourceIndex.get(path),mtime=input?.sourceMtimes?.[path];
        const incompatible=max===undefined||raw.points.some(p=>p.line>max||(p.endLine??p.line)>max);
        const stale=mtime!==undefined&&artifact.mtime!==undefined&&mtime>artifact.mtime;
        const m:Mapped={unit:raw.unit,points:raw.points,branches:raw.branches,functions:raw.functions,reports:[artifact.path],
          ...(incompatible?{state:"incompatible" as const,reason:"Reported source range does not fit the scanned source snapshot."}:
            stale?{state:"stale" as const,reason:"Source modification time is newer than this coverage report."}:{})};
        if(!grouped.has(path))grouped.set(path,[]);
        grouped.get(path)!.push(m);
      }
      const map=new Map([...grouped].map(([path,rows])=>[path,merge(rows)]));
      for(const [path,m] of map){if(!combined.has(path))combined.set(path,[]);combined.get(path)!.push(m);}
      report.artifacts.push({path:artifact.path,format:parsed.format,state:"parsed",mapped:map.size,unmatched,ambiguous});
      report.views.push(makeView("report-"+report.views.length,artifact.path+" · "+parsed.format,project,map));
    }catch{
      report.artifacts.push({path:artifact.path,state:"unavailable",mapped:0,unmatched:0,ambiguous:0,reason:"Unsupported, malformed, or oversized coverage report."});
    }
  }
  const all=new Map([...combined].map(([p,values])=>[p,merge(values)]));
  report.views.unshift(makeView("combined","All reports · measured-site union",project,all));
  return report;
}
export function* coverageCharts(report:CoverageReport):Generator<Flow & {group:string}>{
  let emitted=0;
  for(const f of report.views[0]?.files??[]){
    if(!f.metric.total)continue;
    const routines=f.routines.filter(r=>r.metric.total>0).sort((a,b)=>a.metric.hit/a.metric.total-b.metric.hit/b.metric.total||a.line-b.line);
    for(let offset=0;offset<Math.max(1,routines.length);offset+=12){
      if(emitted++>=MAX_COVERAGE_CHARTS)return;
      const page=routines.slice(offset,offset+12);
      yield {group:"Coverage",coveragePath:f.path,coveragePage:offset/12,
        title:"Coverage · "+f.path+(routines.length>12?" · "+(offset/12+1)+"/"+Math.ceil(routines.length/12):""),
        nodes:[{label:f.metric.hit+"/"+f.metric.total+" measured "+(f.unit??"site")+"s",path:f.path,line:1,kind:f.state==="covered"?"end":f.state==="uncovered"?"error":"decision"},
          ...page.map(r=>({label:r.name+" · "+r.metric.hit+"/"+r.metric.total,path:f.path,line:r.line,kind:r.state==="covered"?"end" as const:r.state==="uncovered"?"error" as const:"decision" as const}))],
        edges:page.map((r,i)=>({from:0,to:i+1,label:"routine sites",dataSite:{path:f.path,line:r.line,column:r.column??1}}))};
    }
  }
}
