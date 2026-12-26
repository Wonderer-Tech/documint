// Pure coverage artifact readers. No test execution, source snippets, network,
// XML entity expansion, or access to paths named by a report.
import { withLanguageTree } from "../analyzer/languageFlows";
import type { Node } from "web-tree-sitter";
export type CoverageFormat="lcov"|"istanbul"|"python"|"cobertura"|"jacoco"|"go";
export interface CoverageCounts { hit:number; total:number }
export interface CoveragePoint { line:number; column?:number; endLine?:number; endColumn?:number; hits:number; statements?:number }
export interface RawFileCoverage { path:string; roots?:string[]; unit:"line"|"block"; points:CoveragePoint[]; branches?:CoverageCounts; functions?:CoverageCounts }
export interface ParsedCoverage { format:CoverageFormat; files:RawFileCoverage[] }
export const MAX_COVERAGE_REPORT_BYTES=12*1024*1024;
export const MAX_COVERAGE_POINTS=250000;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const count=(v:unknown):number|undefined=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:undefined;
const int=(s:unknown):number|undefined=>typeof s==="string"&&/^\d+$/.test(s)?count(Number(s)):count(s);
const positive=(v:unknown):number|undefined=>{const n=int(v);return n!==undefined&&n>0?n:undefined;};
const metric=(values:number[]):CoverageCounts=>({hit:values.filter(n=>n>0).length,total:values.length});
function required(n:number|undefined):number{if(n===undefined)throw Error("Invalid numeric coverage field");return n;}
function cleanPath(v:unknown):string{if(typeof v!=="string"||!v||v.length>4096||/[\u0000-\u001f\u007f\ufffd]/.test(v))throw Error("Invalid report source path");return v;}
function linePoints(map:Map<number,number>):CoveragePoint[]{return [...map].sort((a,b)=>a[0]-b[0]).map(([line,hits])=>({line,hits}));}
function setLine(map:Map<number,number>,line:number,hits:number){map.set(line,Math.max(map.get(line)??0,hits));}
function bounded(files:RawFileCoverage[]):RawFileCoverage[]{
  if(files.length>25000||files.reduce((n,f)=>n+f.points.length,0)>MAX_COVERAGE_POINTS)throw Error("Coverage report exceeds evidence limit");
  return files;
}
export function parseLcov(text:string):ParsedCoverage{
  const files:RawFileCoverage[]=[];let path:string|undefined,lines=new Map<number,number>(),branches=new Map<string,number>(),functions=new Map<string,number>();
  let br=false,fn=false,declaredBranch:CoverageCounts|undefined,declaredFn:CoverageCounts|undefined;
  let brTotal:number|undefined,brHit:number|undefined,fnTotal:number|undefined,fnHit:number|undefined;
  const flush=()=>{
    if(!path)return;
    declaredBranch=brTotal!==undefined&&brHit!==undefined&&brHit<=brTotal?{hit:brHit,total:brTotal}:undefined;
    declaredFn=fnTotal!==undefined&&fnHit!==undefined&&fnHit<=fnTotal?{hit:fnHit,total:fnTotal}:undefined;
    files.push({path,unit:"line",points:linePoints(lines),...(br?{branches:metric([...branches.values()])}:declaredBranch?{branches:declaredBranch}:{}),
      ...(declaredFn?{functions:declaredFn}:fn?{functions:metric([...functions.values()])}:{})});
    path=undefined;lines=new Map();branches=new Map();functions=new Map();br=fn=false;brTotal=brHit=fnTotal=fnHit=undefined;
  };
  for(const raw of text.replace(/^\uFEFF/,"").split(/\r?\n/)){
    if(raw.startsWith("SF:")){if(path)throw Error("Missing LCOV end_of_record");path=cleanPath(raw.slice(3));}
    else if(raw==="end_of_record"){if(!path)throw Error("Unexpected LCOV end_of_record");flush();}
    else if(path&&raw.startsWith("DA:")){
      const [l,h]=raw.slice(3).split(",");setLine(lines,required(positive(l)),required(int(h)));
    }else if(path&&raw.startsWith("BRDA:")){
      const [l,b,i,h]=raw.slice(5).split(",");required(positive(l));if(b===undefined||i===undefined||h===undefined)throw Error("Invalid LCOV branch record");
      const k=JSON.stringify([l,b,i]),hits=h==="-"?0:required(int(h));branches.set(k,Math.max(branches.get(k)??0,hits));br=true;
    }else if(path&&raw.startsWith("FNDA:")){
      const i=raw.indexOf(",",5);if(i<0)throw Error("Invalid LCOV function record");const hits=required(int(raw.slice(5,i))),name=raw.slice(i+1);
      functions.set(name,Math.max(functions.get(name)??0,hits));fn=true;
    }else if(path&&raw.startsWith("BRF:"))brTotal=required(int(raw.slice(4)));
    else if(path&&raw.startsWith("BRH:"))brHit=required(int(raw.slice(4)));
    else if(path&&raw.startsWith("FNF:"))fnTotal=required(int(raw.slice(4)));
    else if(path&&raw.startsWith("FNH:"))fnHit=required(int(raw.slice(4)));
  }
  if(path)throw Error("Incomplete LCOV record");
  if(!files.length)throw Error("No LCOV source records");
  return {format:"lcov",files:bounded(files)};
}
function parseIstanbul(data:Record<string,unknown>):ParsedCoverage{
  const files:RawFileCoverage[]=[];
  for(const [key,v] of Object.entries(data)){
    if(!object(v)||!object(v.statementMap)||!object(v.s))continue;
    const lines=new Map<number,number>();
    for(const [id,loc] of Object.entries(v.statementMap)){
      if(!object(loc)||!object(loc.start))throw Error("Invalid Istanbul statement");
      setLine(lines,required(positive(loc.start.line)),required(count(v.s[id])));
    }
    const counters=(mapping:unknown,values:unknown,branch=false)=>{
      if(!object(mapping)||!object(values))return undefined;
      const numbers:number[]=[];
      for(const id of Object.keys(mapping)){
        const val=values[id];
        if(branch){if(!Array.isArray(val))throw Error("Invalid Istanbul branches");for(const n of val)numbers.push(required(count(n)));}
        else numbers.push(required(count(val)));
      }
      return metric(numbers);
    };
    files.push({path:cleanPath(v.path??key),unit:"line",points:linePoints(lines),branches:counters(v.branchMap,v.b,true),functions:counters(v.fnMap,v.f)});
  }
  if(!files.length)throw Error("No Istanbul file coverage records");
  return {format:"istanbul",files:bounded(files)};
}
function parsePython(data:Record<string,unknown>):ParsedCoverage{
  if(!object(data.files))throw Error("Invalid coverage.py files");
  const files:RawFileCoverage[]=[];
  for(const [path,v] of Object.entries(data.files)){
    if(!object(v)||!Array.isArray(v.executed_lines)||!Array.isArray(v.missing_lines))throw Error("Invalid coverage.py record");
    const lines=new Map<number,number>();
    for(const x of v.missing_lines)setLine(lines,required(positive(x)),0);
    for(const x of v.executed_lines)setLine(lines,required(positive(x)),1);
    if(Array.isArray(v.excluded_lines))for(const x of v.excluded_lines)lines.delete(required(positive(x)));
    let branches:CoverageCounts|undefined;
    if(Array.isArray(v.executed_branches)&&Array.isArray(v.missing_branches)){
      const taken=new Map<string,number>();
      for(const [xs,h] of [[v.missing_branches,0],[v.executed_branches,1]] as const)for(const x of xs){
        if(!Array.isArray(x)||x.length!==2||!x.every(Number.isSafeInteger))throw Error("Invalid coverage.py branch");
        const key=JSON.stringify(x);taken.set(key,Math.max(taken.get(key)??0,h));
      }
      branches=metric([...taken.values()]);
    }
    files.push({path:cleanPath(path),unit:"line",points:linePoints(lines),branches});
  }
  return {format:"python",files:bounded(files)};
}
export function parseGo(text:string):ParsedCoverage{
  const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/);
  if(!/^mode: (?:set|count|atomic)$/.test(lines.shift()??""))throw Error("Invalid Go coverprofile mode");
  const files=new Map<string,Map<string,CoveragePoint>>();
  for(const line of lines){
    if(!line.trim())continue;
    const m=/^(.+):(\d+)\.(\d+),(\d+)\.(\d+)\s+(\d+)\s+(\d+)$/.exec(line);
    if(!m)throw Error("Invalid Go coverprofile block");
    const path=cleanPath(m[1]),start=required(positive(m[2])),column=required(positive(m[3])),end=required(positive(m[4])),endColumn=required(positive(m[5])),
      statements=required(int(m[6])),hits=required(int(m[7]));
    if(end<start||start===end&&endColumn<column)throw Error("Invalid Go block range");
    if(!files.has(path))files.set(path,new Map());
    const k=JSON.stringify([start,column,end,endColumn]),map=files.get(path)!,prior=map.get(k);
    if(prior&&prior.statements!==statements)throw Error("Conflicting Go block statements");
    map.set(k,{line:start,column,endLine:end,endColumn,statements,hits:Math.max(prior?.hits??0,hits)});
  }
  return {format:"go",files:bounded([...files].map(([path,map])=>({path,unit:"block" as const,points:[...map.values()].sort((a,b)=>a.line-b.line||(a.column??0)-(b.column??0))})))};
}
const decode=(s:string)=>s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,e=>{
  const known:Record<string,string>={"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'"};
  if(e in known)return known[e];const n=e.startsWith("&#x")?parseInt(e.slice(3,-1),16):Number(e.slice(2,-1));
  return n>0&&n<=0x10ffff?String.fromCodePoint(n):"\ufffd";
});
function tag(n:Node):{name:string;attrs:Record<string,string>}|undefined{
  if(n.type!=="element")return;
  const opening=n.firstNamedChild;if(!opening)return;
  // Read opening tag only, not full subtree. Grammar validates XML nesting.
  const s=opening.text,name=/^<([\w:.-]+)/.exec(s)?.[1];if(!name)return;
  const attrs:Record<string,string>=Object.create(null);
  for(const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))attrs[m[1]]=decode(m[2]??m[3]);
  return {name,attrs};
}
function parseXml(root:Node):ParsedCoverage{
  if(root.hasError)throw Error("Invalid coverage XML");
  const element=root.namedChildren.find(n=>n.type==="element");
  const top=element&&tag(element);if(!element||!top||!["coverage","report"].includes(top.name))throw Error("Unrecognized coverage XML schema");
  const format=top.name==="coverage"?"cobertura":"jacoco";
  const sources:string[]=[],files:RawFileCoverage[]=[];
  if(format==="cobertura")for(const e of element.descendantsOfType("element")){
    if(tag(e)?.name==="source"){
      const value=e.text.replace(/^<source[^>]*>/,"").replace(/<\/source>$/,"").trim();
      if(value&&value.length<=4096)sources.push(decode(value));
    }
  }
  // Traverse explicit schema elements; method lines are duplicated in the
  // Cobertura class summary and must not be counted twice.
  const stack:{node:Node;pkg?:string}[]=[{node:element}];
  while(stack.length){
    const {node,pkg}=stack.pop()!,t=tag(node);
    const packageName=t?.name==="package"?t.attrs.name:pkg;
    if(t&&(format==="cobertura"&&t.name==="class"||format==="jacoco"&&t.name==="sourcefile")){
      const path=cleanPath(format==="cobertura"?t.attrs.filename:(packageName?packageName+"/":"")+cleanPath(t.attrs.name));
      const lines=new Map<number,number>(),branches=new Map<number,CoverageCounts>();
      let conflict=false;
      const work=[node];
      while(work.length){
        const c=work.pop()!,q=tag(c);
        if(q?.name==="methods"||q?.name==="method")continue;
        if(q?.name==="line"){
          const a=q.attrs,l=required(positive(format==="cobertura"?a.number:a.nr));
          setLine(lines,l,required(int(format==="cobertura"?a.hits:a.ci)));
          let b:CoverageCounts|undefined;
          if(format==="jacoco"){
            const mb=required(int(a.mb??"0")),cb=required(int(a.cb??"0"));b={hit:cb,total:mb+cb};
          }else if(a.branch==="true"){
            const m=/\((\d+)\/(\d+)\)/.exec(a["condition-coverage"]??"");
            if(m){b={hit:required(int(m[1])),total:required(int(m[2]))};if(b.hit>b.total)throw Error("Invalid Cobertura branch count");}
            else conflict=true;
          }
          if(b){const prior=branches.get(l);if(prior&&(prior.hit!==b.hit||prior.total!==b.total))conflict=true;branches.set(l,b);}
          continue;
        }
        for(const child of c.namedChildren)if(child.type==="content"||child.type==="element")work.push(child);
      }
      const b=[...branches.values()].reduce((s,v)=>({hit:s.hit+v.hit,total:s.total+v.total}),{hit:0,total:0});
      files.push({path,roots:format==="cobertura"?sources:undefined,unit:"line",points:linePoints(lines),branches:!conflict&&branches.size?b:undefined});
      continue;
    }
    for(const child of node.namedChildren)if(child.type==="content"||child.type==="element")stack.push({node:child,pkg:packageName});
  }
  if(!files.length)throw Error("No XML coverage file records");
  return {format,files:bounded(files)};
}
export async function parseCoverageArtifact(path:string,text:string):Promise<ParsedCoverage>{
  if(Buffer.byteLength(text)>MAX_COVERAGE_REPORT_BYTES)throw Error("Coverage artifact too large");
  const trimmed=text.trimStart().replace(/^\uFEFF/,"");
  if(trimmed.startsWith("<")){
    // Standard external DOCTYPE declarations are inert in Tree-sitter; user
    // entities/internal subsets are not needed and are rejected.
    if(/<!ENTITY\b/i.test(text)||/<!DOCTYPE[^>]*\[/i.test(text))throw Error("Coverage XML contains unsupported entity declarations");
    return withLanguageTree({path,content:text,language:"xml"},"xml",parseXml);
  }
  if(trimmed.startsWith("{")){
    const data:unknown=JSON.parse(text.replace(/^\uFEFF/,""));
    if(!object(data))throw Error("Invalid coverage JSON");
    return object(data.files)&&object(data.meta)?parsePython(data):parseIstanbul(data);
  }
  if(/^mode: /m.test(trimmed))return parseGo(text);
  if(/(?:^|\n)SF:/.test(text))return parseLcov(text);
  throw Error("Unsupported coverage artifact format");
}
