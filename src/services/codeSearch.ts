import type {ProjectAnalysis} from "../analyzer/sourceAnalyzer";
import type {ApiExplorer} from "./apiExplorer";
import type {DatabaseEr} from "./databaseEr";
import {safeSearchIdentifier} from "../analyzer/codeSearchFacts";
export type SearchKind="file"|"function"|"class"|"symbol"|"call"|"dependency"|"api"|"database"|"entry";
export interface SearchDocument {kind:SearchKind;name:string;path:string;line:number;endLine?:number;language:string;detail?:string;functionId?:string;calleeId?:string;caller?:string;callee?:string;journeyId?:string;entityId?:string;target?:{path:string;line:number;name:string}}
type Posting=[number,number,number]; // document, field weight, source line
export interface CodeSearchIndex {documents:SearchDocument[];terms:[string,Posting[]][];stats:{files:number;identifierFiles:number;unavailableFiles:number;partialFiles:number;omittedSites:number;omittedDocuments:number;omittedPostings:number;partial:boolean}}
export interface SearchFilters {kind?:string;language?:string;path?:string}
export interface SearchHit {id:number;score:number;matched:number;total:number;evidence:{term:string;indexed:string;line:number}[];exact:boolean}
export interface CodeSearchResults {hits:SearchHit[];total:number;queryTerms:string[];ignored:string[];limited:boolean}
const MAX_DOCUMENTS=16000,MAX_POSTINGS=280000,MAX_TERMS_PER_DOCUMENT=512;
// Same standalone function runs at index time and in the offline reader.
// Retain compound forms and split camelCase, snake_case, acronyms and digits.
export function codeSearchTerms(value:string,compounds=true):string[]{
 const out=new Set<string>();
 for(const raw of value.normalize("NFKC").slice(0,12000).match(/[\p{L}\p{M}\p{N}_$-]+/gu)??[]){
  const split=raw.replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu,"$1 $2").replace(/([\p{Lu}])([\p{Lu}][\p{Ll}])/gu,"$1 $2").replace(/([\p{L}])(\d)/gu,"$1 $2").replace(/(\d)([\p{L}])/gu,"$1 $2").split(/[_$\s-]+/u).filter(Boolean);
  for(const p of split){const t=p.toLowerCase();if(t.length<=80&&(t.length>1||/^\p{L}$/u.test(t)))out.add(t);}
  if(compounds&&split.length>1){const t=split.join("").toLowerCase();if(t.length<=80)out.add(t);}
 }
 return [...out];
}
const pathOf=(p:string)=>p.replace(/\\/g,"/").replace(/^\.\//,"");
const validPath=(p:string)=>!!p&&!p.startsWith("/")&&!/^[A-Za-z]:/.test(p)&&!/[\u0000-\u001f\u007f]/.test(p)&&!p.split("/").some(x=>!x||x==="."||x==="..");
const validName=(s:string)=>s.length>0&&s.length<=160&&!/[\u0000-\u001f\u007f<>]/.test(s)&&!/[A-Za-z0-9_-]{48,}/.test(s);
const safeImport=(s:string)=>s.length<=200&&/^[\p{L}\p{N}_$@./:+-]+$/u.test(s)&&!s.includes("://");
const symbolKind=(kind:string):SearchKind=>kind==="function"||kind==="method"?"function":kind==="class"||kind==="struct"||kind==="interface"||kind==="trait"?"class":"symbol";
export function buildCodeSearchIndex(project:ProjectAnalysis,api?:ApiExplorer,database?:DatabaseEr,cancelled=()=>false):CodeSearchIndex{
 const index:CodeSearchIndex={documents:[],terms:[],stats:{files:project.files.length,identifierFiles:0,unavailableFiles:0,partialFiles:0,omittedSites:0,omittedDocuments:0,omittedPostings:0,partial:false}};
 const postings=new Map<string,Posting[]>(),docTerms:Map<string,Posting>[]=[];
 let totalPostings=0;
 function add(doc:SearchDocument):number|undefined{
  if(!validPath(doc.path)||!validName(doc.name)||!Number.isSafeInteger(doc.line)||doc.line<1){index.stats.omittedDocuments++;return undefined;}
  if(index.documents.length>=MAX_DOCUMENTS){index.stats.omittedDocuments++;return undefined;}
  const id=index.documents.push(doc)-1;docTerms.push(new Map());
  terms(id,doc.name,8,doc.line);terms(id,doc.path,4,doc.line);terms(id,doc.kind,2,doc.line);
  terms(id,doc.language,1,doc.line);return id;
 }
 function terms(id:number|undefined,value:string,weight:number,line:number){
  if(id===undefined||!value)return;
  const map=docTerms[id];
  for(const t of codeSearchTerms(value)){
   const previous=map.get(t);
   if(previous){if(weight>previous[1]){previous[1]=weight;previous[2]=line;}continue;}
   if(map.size>=MAX_TERMS_PER_DOCUMENT||totalPostings>=MAX_POSTINGS){index.stats.omittedPostings++;continue;}
   const p:Posting=[id,weight,line];map.set(t,p);if(!postings.has(t))postings.set(t,[]);postings.get(t)!.push(p);totalPostings++;
  }
 }
 const paths=new Map(project.files.map(f=>[pathOf(f.path),f]));
 const functions=project.callGraph?.functions??[],functionsByPath=new Map<string,typeof functions>(),byId=new Map(functions.map(f=>[f.id,f]));
 for(const fn of functions){const p=pathOf(fn.path);if(!functionsByPath.has(p))functionsByPath.set(p,[]);functionsByPath.get(p)!.push(fn);}
 const functionDocs=new Map<string,number>();
 const files=new Map<string,number>();
 // Primary definitions first. Source signatures and literal bodies are never
 // persisted in the search payload; only parser identifiers and structural facts.
 for(const f of [...project.files].sort((a,b)=>a.path.localeCompare(b.path))){
  if(cancelled()){index.stats.partial=true;break;}
  const path=pathOf(f.path),lang=f.language;
  const file=add({kind:"file",name:path.split("/").pop()??path,path,line:1,language:lang,detail:"Source file"});
  if(file!==undefined)files.set(path,file);
  const identity=new Map<string,number[]>();
  const remember=(name:string,line:number,id:number|undefined)=>{if(id===undefined)return;const k=JSON.stringify([name,line]);if(!identity.has(k))identity.set(k,[]);identity.get(k)!.push(id);};
  for(const s of [...f.symbols].sort((a,b)=>a.line-b.line||a.name.localeCompare(b.name))){
   const id=add({kind:symbolKind(s.kind),name:s.name,path,line:s.line,language:lang,detail:s.kind+(s.exported?" · exported":"")});
   remember(s.name,s.line,id);
   terms(file,s.name,3,s.line);if(s.exported)terms(id,"export public",2,s.line);
  }
  // Nested callable definitions and grammar-proven routine ranges supplement
  // the symbol list. Never resolve multiple same-line names by guesswork.
  const fnCount=new Map<string,number>();
  for(const fn of functionsByPath.get(path)??[]){const k=JSON.stringify([fn.name,fn.line]);fnCount.set(k,(fnCount.get(k)??0)+1);}
  for(const fn of functionsByPath.get(path)??[]){
   if(fn.name==="(module)")continue;
   const k=JSON.stringify([fn.name,fn.line]),matches=identity.get(k)??[];
   const unique=fnCount.get(k)===1&&matches.length===1&&index.documents[matches[0]].kind==="function"?matches[0]:undefined;
   const id=unique??add({kind:"function",name:fn.name,path,line:fn.line,language:lang,detail:"Callable declaration",functionId:fn.id});
   if(id!==undefined){index.documents[id].functionId=fn.id;functionDocs.set(fn.id,id);if(unique===undefined)remember(fn.name,fn.line,id);}
  }
  const regions:{start:number;end:number;id:number}[]=[];
  for(const r of f.complexity?.routines??[]){
   if(r.kind!=="routine")continue;
   const matches=(identity.get(JSON.stringify([r.name,r.line]))??[]).filter(i=>index.documents[i].kind==="function");
   if(matches.length>1)continue;
   const id=matches[0]??add({kind:"function",name:r.name,path,line:r.line,endLine:r.endLine,language:lang,detail:"Parsed routine range"});
   if(id===undefined)continue;
   index.documents[id].endLine=r.endLine;regions.push({start:r.line,end:r.endLine,id});
   if(matches.length===0)remember(r.name,r.line,id);
  }
  regions.sort((a,b)=>a.start-b.start||a.end-b.end);
  if(f.searchFacts?.state==="measured"){
   index.stats.identifierFiles++;index.stats.omittedSites+=f.searchFacts.omitted;if(f.searchFacts.partial)index.stats.partialFiles++;
   let cursor=0,active:typeof regions=[];
   for(const [name,line] of [...f.searchFacts.sites].sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]))){
    if(!safeSearchIdentifier(name))continue;
    while(cursor<regions.length&&regions[cursor].start<=line)active.push(regions[cursor++]);
    active=active.filter(r=>r.end>=line);
    // The narrowest unique routine is the nearest lexical line-range
    // candidate; equal ranges are ambiguous and remain file-level evidence.
    let best:typeof regions[number]|undefined,tie=false;
    for(const r of active){const width=r.end-r.start;if(!best||width<best.end-best.start){best=r;tie=false;}else if(width===best.end-best.start&&r.id!==best.id)tie=true;}
    if(best&&!tie)terms(best.id,name,3,line);
    terms(file,name,1,line);
   }
  }else index.stats.unavailableFiles++;
  for(const i of f.imports)if(safeImport(i.source))terms(file,i.source,3,i.line);
 }
 // Cross-file edges are only those already resolved by source analysis.
 for(const e of project.callGraph?.edges??[]){
  if(cancelled()){index.stats.partial=true;break;}
  const a=byId.get(e.from),b=byId.get(e.to);if(!a||!b)continue;
  const path=pathOf(a.path),target=pathOf(b.path),f=paths.get(path);
  if(!f||!paths.has(target)||!validPath(target)||!validName(a.name)||!validName(b.name))continue;
  const line=e.sites[0]?.line??a.line;
  const id=add({kind:"call",name:a.name+" → "+b.name,path,line,language:f.language,detail:e.sites.length+" resolved call site(s)",functionId:a.id,calleeId:b.id,caller:a.name,callee:b.name,target:{path:target,line:b.line,name:b.name}});
  terms(id,b.name,8,line);terms(id,target,4,line);terms(id,"calls caller callee invocation",2,line);
  terms(functionDocs.get(a.id),b.name,3,line);terms(functionDocs.get(b.id),a.name,2,b.line);
 }
 const seenImports=new Set<string>();
 for(const e of project.internalDependencies){
  if(cancelled()){index.stats.partial=true;break;}
  const path=pathOf(e.from),target=pathOf(e.to),f=paths.get(path);if(!f||!paths.has(target)||!validPath(target))continue;
  const k=JSON.stringify([path,target]);if(seenImports.has(k))continue;seenImports.add(k);
  const line=f.imports.find(i=>i.resolvedPath&&pathOf(i.resolvedPath)===target)?.line??1;
  const id=add({kind:"dependency",name:target,path,line,language:f.language,detail:"Resolved source import",target:{path:target,line:1,name:target}});
  terms(id,"imports dependency module",3,line);
 }
 for(const op of api?.operations??[]){
  if(cancelled()){index.stats.partial=true;break;}
  const path=pathOf(op.file),f=paths.get(path);if(!f)continue;
  const pattern=op.mountedPatterns.length===1?op.mountedPatterns[0]:op.pattern;
  const id=add({kind:"api",name:op.method+" "+(pattern??"(dynamic path)"),path,line:op.line,language:f.language,detail:op.origin+" endpoint",journeyId:op.journeyId});
  terms(id,"api endpoint route request response "+op.method,3,op.line);
  for(const p of op.mountedPatterns)terms(id,p,6,op.line);
  for(const h of op.handlers){if(h.name&&validName(h.name))terms(id,h.name,5,op.line);if(h.file&&paths.has(pathOf(h.file)))terms(id,pathOf(h.file),3,op.line);}
  for(const r of [...op.request,...op.handlers.flatMap(h=>h.request)]){if(r.name&&safeSearchIdentifier(r.name))terms(id,r.name,3,op.line);for(const field of r.fields??[])if(safeSearchIdentifier(field.name))terms(id,field.name,3,op.line);}
  for(const r of [...op.responses,...op.handlers.flatMap(h=>h.responses)]){if(r.status&&/^\d{3}$/.test(r.status))terms(id,r.status,4,op.line);if(safeSearchIdentifier(r.method))terms(id,r.method,2,op.line);for(const field of r.fields??[])if(safeSearchIdentifier(field.name))terms(id,field.name,3,op.line);}
 }
 for(const e of database?.entities??[]){
  if(cancelled()){index.stats.partial=true;break;}
  const path=pathOf(e.site.file),f=paths.get(path);if(!f)continue;
  const id=add({kind:"database",name:e.name,path,line:e.site.line,language:f.language,detail:e.format+" entity",entityId:e.id});
  terms(id,"database table schema model entity "+e.format,3,e.site.line);
  for(const field of e.fields){if(validName(field.name))terms(id,field.name,5,field.line);if(field.type&&safeSearchIdentifier(field.type))terms(id,field.type,2,field.line);}
 }
 for(const e of project.callGraph?.entries??[]){
  if(cancelled()){index.stats.partial=true;break;}
  const path=pathOf(e.path),f=paths.get(path);if(!f||!validName(e.label))continue;
  const id=add({kind:"entry",name:e.label,path,line:e.line,language:f.language,detail:e.kind+" entry candidate",journeyId:e.id});
  terms(id,"entry workflow journey "+e.kind,3,e.line);
  for(const t of e.targets){const fn=byId.get(t.id);if(fn&&validName(fn.name))terms(id,fn.name,5,e.line);}
 }
 for(const p of project.entryPoints){const id=files.get(pathOf(p));terms(id,"entry point startup",3,1);}
 index.terms=[...postings].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 index.stats.partial||=!!(index.stats.omittedDocuments||index.stats.omittedPostings||index.stats.omittedSites||index.stats.unavailableFiles||index.stats.partialFiles);
 return index;
}

// One self-contained deterministic ranker, injected unchanged into the
// offline reader. No model inference, network, eval, or generated answer.
export function rankCodeSearch(index:CodeSearchIndex,query:string,filters:SearchFilters={},tokenize=codeSearchTerms):CodeSearchResults{
 const MAX_RESULTS=200,MAX_QUERY_TERMS=20;
 const text=query.normalize("NFKC").slice(0,400).trim();
 const stop=new Set("a an the of to for in on at by with is are was were be been being do does did can could would should will how what where which who when why me please find show tell explain look code implementation implemented implements implement located location source project logic works work happens handled handling from into that this these those and or as it its i want need about কোথায় কোথায় কিভাবে কী কি কোন কে করে করা হয় হয় আছে দেখাও খুঁজে বের দাও".split(" "));
 // Small transparent domain vocabulary. Variants are lower-weight matches,
 // not inferred semantic equivalents. English is primary; common Bengali
 // technical queries are supported via explicit lexical aliases.
 const groups=[
  ["login","signin","authenticate","authentication","auth","logon","লগইন","প্রমাণীকরণ"],
  ["logout","signout","logoff","লগআউট"],
  ["validate","validation","validating","validates","validator","validated","verify","verification","যাচাই"],
  ["submit","submission","submitting","submitted","সাবমিট"],
  ["save","saved","saving","persist","persisted","persistence","store","stored","storing","storage","সংরক্ষণ"],
  ["delete","remove","deletion","removed","মুছতে"],
  ["create","insert","creation","add","তৈরি"],
  ["update","modify","edit","patch","আপডেট"],
  ["fetch","retrieve","read","load","get"],
  ["request","req","requests","অনুরোধ"],
  ["response","res","responses","returns","return"],
  ["password","passwd","pwd","পাসওয়ার্ড","পাসওয়ার্ড"],
  ["user","account","users","accounts","ইউজার"],
  ["permission","authorize","authorization","access","permissions"],
  ["error","exception","failure","errors","exceptions","ত্রুটি"],
  ["configuration","config","settings","configure"],
  ["database","db","sql","ডাটাবেস","ডেটাবেস"],
  ["endpoint","route","api","routes","endpoints","এপিআই"],
  ["payment","checkout","billing","পেমেন্ট"],
  ["test","testing","tests","coverage","টেস্ট"],
  ["dependency","dependencies","import","imports","module","modules"],
  ["call","calls","caller","callers","callee","callees","invoke","invocation"],
  ["function","functions","method","methods","routine","routines","ফাংশন"],
  ["class","classes"],
  ["file","files","ফাইল"],
  ["table","tables","schema","entity","entities","model","models"],
  ["search","searching","query","lookup","খুঁজে","খোঁজ"],
  ["form","forms","ফর্ম"],
  ["handle","handled","handler","handlers","handles","handling","processing","process"],
 ];
 const aliases=new Map<string,string[]>();for(const g of groups)for(const word of g)aliases.set(word,g);
 const originals=tokenize(text,false);
 const direction=/\b(?:who|what|which)\s+calls?\b|\bcallers?\s+(?:of|for)\b/i.test(text)?"incoming":/\b(?:what|which)\s+(?:does|do)\b.*\bcalls?\b|\bcallees?\s+(?:of|for)\b/i.test(text)?"outgoing":"";
 const kindIntent:SearchKind|undefined=direction?"call":/\b(?:api|endpoint|route|http)\b/i.test(text)?"api":/\b(?:database|table|schema|entity)\b/i.test(text)?"database":/\b(?:dependency|dependencies|imports?)\b/i.test(text)?"dependency":/\b(?:functions?|methods?|routines?)\b/i.test(text)?"function":/\bclasses?\b/i.test(text)?"class":/\bfiles?\b/i.test(text)?"file":undefined;
 const phrases=[...text.matchAll(/"([^"]{1,160})"/g)].map(m=>tokenize(m[1],false).join(" ")).filter(Boolean);
 const intentTerms=new Set(direction?["call","calls","caller","callers","callee","callees"]:kindIntent==="api"?["api","endpoint","endpoints","route","routes","http"]:kindIntent==="database"?["database","table","tables","schema","entity","entities"]:kindIntent==="dependency"?["dependency","dependencies","import","imports"]:kindIntent==="function"?["function","functions","method","methods","routine","routines"]:kindIntent==="class"?["class","classes"]:kindIntent==="file"?["file","files"]:[]);
 let wanted=originals.filter(t=>!stop.has(t)&&!intentTerms.has(t));
 if(!wanted.length)wanted=originals.filter(t=>!stop.has(t));
 if(!wanted.length&&originals.length===1)wanted=originals;
 const ignored=originals.filter(t=>!wanted.includes(t));
 const queryTerms=wanted.slice(0,MAX_QUERY_TERMS);
 const lower=(term:string)=>{let a=0,b=index.terms.length;while(a<b){const m=(a+b)>>1;if(index.terms[m][0]<term)a=m+1;else b=m;}return a;};
 const find=(term:string)=>{const i=lower(term);return index.terms[i]?.[0]===term?index.terms[i][1]:undefined;};
 const eligible=(d:SearchDocument)=>(!filters.kind||d.kind===filters.kind)&&(!filters.language||d.language===filters.language)&&(!filters.path||d.path.toLowerCase().includes(filters.path.toLowerCase()));
 const candidates=new Map<number,{score:number;evidence:SearchHit["evidence"]}>();
 const variants=(term:string)=>{
  const map=new Map<string,number>([[term,1]]);
  for(const t of aliases.get(term)??[])if(t!==term)map.set(t,.58);
  // Conservative suffix variations plus prefix completion when no exact term.
  const stems=[term.length>4&&term.endsWith("ies")?term.slice(0,-3)+"y":"",term.length>3&&term.endsWith("s")&&!/ss$|us$|is$/.test(term)?term.slice(0,-1):"",term.length>5&&term.endsWith("ing")?term.slice(0,-3):"",term.length>4&&term.endsWith("ed")?term.slice(0,-2):""];
  for(const t of stems)if(t&&!map.has(t))map.set(t,.72);
  if(term.length>=3&&!find(term)){const start=lower(term);for(let i=start;i<Math.min(start+14,index.terms.length)&&index.terms[i][0].startsWith(term);i++){const t=index.terms[i][0];if(!map.has(t))map.set(t,.48);}}
  return map;
 };
 for(const term of queryTerms){
  const matches=new Map<number,{score:number;indexed:string;line:number}>();
  for(const [variant,factor] of variants(term)){
   const list=find(variant);if(!list)continue;
   const idf=Math.log(1+(index.documents.length-list.length+.5)/(list.length+.5));
   for(const [id,weight,line] of list){
    const d=index.documents[id];if(!d||!eligible(d))continue;
    const score=factor*(1+idf)*weight;
    if(score>(matches.get(id)?.score??0))matches.set(id,{score,indexed:variant,line});
   }
  }
  for(const [id,m] of matches){const v=candidates.get(id)??{score:0,evidence:[]};v.score+=m.score;v.evidence.push({term,indexed:m.indexed,line:m.line});candidates.set(id,v);}
 }
 const hits:SearchHit[]=[];
 const compact=(s:string)=>tokenize(s,false).join("");
 const clean=text.replace(/^"|"$/g,"");
 const exactQuery=compact(clean);
 const minimum=Math.max(1,Math.ceil(queryTerms.length/2));
 if(!queryTerms.length){
  if(filters.kind||filters.language||filters.path)for(let id=0;id<index.documents.length;id++)if(eligible(index.documents[id]))hits.push({id,score:0,matched:0,total:0,evidence:[],exact:false});
 }else for(const [id,v] of candidates){
  const d=index.documents[id];
  if(v.evidence.length<minimum)continue;
  const nameWords=tokenize(d.name,false).join(" "),pathWords=tokenize(d.path,false).join(" ");
  if(phrases.some(p=>!(" "+nameWords+" ").includes(" "+p+" ")&&!(" "+pathWords+" ").includes(" "+p+" ")))continue;
  const exact=!!exactQuery&&(compact(d.name)===exactQuery||compact(d.path)===exactQuery);
  let score=v.score*(.5+.5*v.evidence.length/queryTerms.length)+(exact?75:0);
  if(kindIntent&&d.kind===kindIntent)score*=1.55;
  if(direction&&d.kind==="call"){
   const focus=tokenize(direction==="incoming"?d.callee??"":d.caller??"",false);
   const focusMatches=queryTerms.filter(t=>focus.includes(t)||(aliases.get(t)??[]).some(a=>focus.includes(a))).length;
   score*=.25+2.5*Math.pow(focusMatches/queryTerms.length,3);
  }
  hits.push({id,score,matched:v.evidence.length,total:queryTerms.length,evidence:v.evidence,exact});
 }
 hits.sort((a,b)=>Number(b.exact)-Number(a.exact)||b.matched-a.matched||b.score-a.score||a.id-b.id);
 return {hits:hits.slice(0,MAX_RESULTS),total:hits.length,queryTerms,ignored,limited:hits.length>MAX_RESULTS||wanted.length>MAX_QUERY_TERMS||query.length>400};
}
