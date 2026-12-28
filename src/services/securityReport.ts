import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import type { DataEdge, DataGraph, DataSite } from "../analyzer/jsDataFlow";
import type { SecurityCategory, SecurityFacts, SecurityRule, SecuritySource, SecuritySink } from "../analyzer/securityFacts";
import type { Flow } from "../analyzer/sourceFlows";
import {normalizeProjectPath as norm} from "./structuralModule";

export type SecuritySeverity="high"|"medium"|"review";
export interface SecurityStep extends DataSite { label:string; relation?:string;transfer?:DataSite }
export interface SecurityFinding extends DataSite {id:string;rule:SecurityRule;label:string;severity:SecuritySeverity;kind:"trace"|"direct";source?:{path:string;line:number;column:number;label:string;category:SecurityCategory};steps:SecurityStep[];omittedSteps:number}
export interface SecurityReport {findings:SecurityFinding[];totals:Record<SecuritySeverity,number>;coverage:{path:string;language:string;state:SecurityFacts["state"];method:string;reason?:string}[];omitted:number;sourceCount:number;sinkCount:number;unresolvedCalls:number;unresolvedCallBreakdown?:DataGraph["unresolvedCallBreakdown"];dynamicReceiverBreakdown?:DataGraph["dynamicReceiverBreakdown"];producedReceiverBreakdown?:DataGraph["producedReceiverBreakdown"];callResultBreakdown?:DataGraph["callResultBreakdown"];mongoCalls?:DataGraph["mongoCalls"];stringCalls?:DataGraph["stringCalls"];unresolvedStringMethods?:DataGraph["unresolvedStringMethods"];arrayCalls?:DataGraph["arrayCalls"];unresolvedArrayMethods?:DataGraph["unresolvedArrayMethods"];runtimeCalls?:DataGraph["runtimeCalls"];unresolvedOtherMethods?:DataGraph["unresolvedOtherMethods"]}
export const SECURITY_TRACE_PAGE_EDGES = 12;
export const MAX_SECURITY_FINDINGS=600,MAX_SECURITY_STEPS=80,MAX_SECURITY_CHARTS=240;
export const securityRules:Record<SecurityRule,{title:string;advice:string;severity:SecuritySeverity;category?:SecurityCategory}>={
  "hardcoded-credential":{title:"Hardcoded credential candidate",advice:"Review whether this is a real credential. Remove real secrets from source, rotate exposed credentials and use a secret store.",severity:"high"},
  "dynamic-code":{title:"Dynamic code evaluation",advice:"Avoid evaluating dynamically constructed code; use a fixed set of permitted operations.",severity:"review"},
  "dynamic-sql":{title:"Dynamic SQL construction",advice:"Use parameterized queries with values bound separately; validate dynamic identifiers against an allowlist.",severity:"review"},
  "tls-disabled":{title:"TLS verification configuration",advice:"Keep certificate verification enabled and configure trusted certificates correctly.",severity:"high"},
  sql:{title:"Potential SQL injection",advice:"Bind input as query parameters rather than composing SQL text from untrusted values.",severity:"high",category:"untrusted"},
  command:{title:"Potential command injection",advice:"Avoid shell interpretation; use a fixed executable with validated arguments.",severity:"high",category:"untrusted"},
  html:{title:"Potential unsafe HTML output",advice:"Prefer text-safe output or vetted context-specific HTML sanitization.",severity:"high",category:"untrusted"},
  code:{title:"Potential unsafe code evaluation",advice:"Avoid executing untrusted data as code.",severity:"high",category:"untrusted"},
  path:{title:"Potential unsafe filesystem path",advice:"Resolve and validate paths against a permitted root and access policy.",severity:"medium",category:"untrusted"},
  redirect:{title:"Potential open redirect",advice:"Restrict redirect destinations to permitted local routes or explicitly allowed origins.",severity:"medium",category:"untrusted"},
  logging:{title:"Potential sensitive logging",advice:"Redact sensitive fields before logging and restrict log access.",severity:"high",category:"sensitive"},
  network:{title:"Potential sensitive outbound data",advice:"Review destination, authorization, data minimization and transport protections; outbound use may be intentional.",severity:"review",category:"sensitive"},
  "network-url":{title:"Potential untrusted network destination",advice:"Validate permitted schemes, hosts and destinations; server-side fetches may require SSRF protections.",severity:"medium",category:"untrusted"},
  response:{title:"Potential sensitive response data",advice:"Review response authorization and redact fields that should not be exposed.",severity:"high",category:"sensitive"},
};
const order=(a:DataSite,b:DataSite)=>a.path.localeCompare(b.path)||a.line-b.line||a.column-b.column;
export function buildSecurityReport(project:ProjectAnalysis):SecurityReport{
  const report:SecurityReport={findings:[],totals:{high:0,medium:0,review:0},coverage:[],omitted:0,sourceCount:0,sinkCount:0,unresolvedCalls:project.dataGraph?.unresolvedCalls??0,unresolvedCallBreakdown:project.dataGraph?.unresolvedCallBreakdown,dynamicReceiverBreakdown:project.dataGraph?.dynamicReceiverBreakdown,producedReceiverBreakdown:project.dataGraph?.producedReceiverBreakdown,callResultBreakdown:project.dataGraph?.callResultBreakdown,mongoCalls:project.dataGraph?.mongoCalls,stringCalls:project.dataGraph?.stringCalls,unresolvedStringMethods:project.dataGraph?.unresolvedStringMethods,arrayCalls:project.dataGraph?.arrayCalls,unresolvedArrayMethods:project.dataGraph?.unresolvedArrayMethods,runtimeCalls:project.dataGraph?.runtimeCalls,unresolvedOtherMethods:project.dataGraph?.unresolvedOtherMethods};
  const entries=new Map<string,Set<string>>();
  for(const e of project.callGraph?.entries??[])for(const t of e.targets){
    const kind=e.kind==="route"?"route":e.kind==="dom"||e.kind==="jsx"?"event":undefined;
    if(!kind)continue;
    if(!entries.has(t.id))entries.set(t.id,new Set());
    entries.get(t.id)!.add(kind);
  }
  const sources:SecuritySource[]=[],sinks:SecuritySink[]=[],direct:SecurityFinding[]=[];
  for(const f of project.files){
    const facts=f.securityFacts;
    report.coverage.push({path:f.path,language:f.language,state:facts?.state??"not-applicable",method:facts?.method??"No security parser available",reason:facts?.reason});
    if(!facts)continue;
    report.omitted+=facts.omitted;
    sources.push(...facts.sources.filter(s=>!s.handler||entries.get(s.handler)?.has(s.entry??"route")));
    sinks.push(...facts.sinks.filter(s=>!s.handler||entries.get(s.handler)?.has("route")));
    for(const s of facts.direct)direct.push({...s,id:"",severity:securityRules[s.rule].severity,kind:"direct",steps:[],omittedSteps:0});
  }
  const graph=project.dataGraph,nodes=new Map(graph?.nodes.map(n=>[n.id,n])??[]);
  const adjacency=new Map<string,DataEdge[]>();
  for(const e of graph?.edges??[]){
    if(!nodes.has(e.from)||!nodes.has(e.to))continue;
    if(!adjacency.has(e.from))adjacency.set(e.from,[]);
    adjacency.get(e.from)!.push(e);
  }
  sources.sort(order);sinks.sort(order);direct.sort(order);
  report.sourceCount=sources.filter(s=>nodes.has(s.node)).length;report.sinkCount=sinks.filter(s=>nodes.has(s.node)).length;
  const traces:SecurityFinding[]=[];
  const retained:Record<SecuritySeverity,number>={high:0,medium:0,review:0};
  const traceKeys=new Set<string>();
  const addTrace=(s:SecuritySink,origin:SecuritySource,previous:Map<string,DataEdge|undefined>)=>{
    const key=JSON.stringify([s.path,s.line,s.column,s.rule]);
    if(traceKeys.has(key))return;
    traceKeys.add(key);
    const rule=securityRules[s.rule];report.totals[rule.severity]++;
    if(retained[rule.severity]>=MAX_SECURITY_FINDINGS){report.omitted++;return;}
    retained[rule.severity]++;
    const reversed:SecurityStep[]=[];let total=0;
    let id=s.node;
    while(id!==origin.node){
      const edge=previous.get(id);if(!edge)break;
      const node=nodes.get(id)!;
      if(reversed.length<MAX_SECURITY_STEPS)reversed.push({path:node.path,line:node.line,column:1,label:node.label,relation:edge.label,transfer:edge.site});
      total++;id=edge.from;
    }
    const root=nodes.get(origin.node)!;
    if(reversed.length<MAX_SECURITY_STEPS)reversed.push({path:root.path,line:root.line,column:1,label:root.label});
    total++;
    traces.push({id:"",path:s.path,line:s.line,column:s.column,rule:s.rule,label:s.label,severity:rule.severity,kind:"trace",
      source:{path:origin.path,line:origin.line,column:origin.column,label:origin.label,category:origin.category},steps:reversed.reverse(),omittedSteps:Math.max(0,total-reversed.length)});
  };
  for(const category of ["untrusted","sensitive"] as const){
    const previous=new Map<string,DataEdge|undefined>(),originByNode=new Map<string,SecuritySource>(),queue:string[]=[];
    for(const source of sources)if(source.category===category&&nodes.has(source.node)&&!previous.has(source.node)){
      previous.set(source.node,undefined);originByNode.set(source.node,source);queue.push(source.node);
    }
    // Multi-source BFS retains one shortest, deterministic representative path
    // per sink/category. Cycles and shared subgraphs do not multiply work.
    for(let i=0;i<queue.length;i++){
      const id=queue[i];
      for(const e of adjacency.get(id)??[])if(!previous.has(e.to)){
        previous.set(e.to,e);originByNode.set(e.to,originByNode.get(id)!);queue.push(e.to);
      }
    }
    for(const sink of sinks){
      if(securityRules[sink.rule].category!==category)continue;
      const origin=originByNode.get(sink.node);
      if(origin)addTrace(sink,origin,previous);
    }
  }
  const directKeys=new Set<string>();
  for(const d of direct){
    const key=JSON.stringify([d.path,d.line,d.column,d.rule]);
    if(directKeys.has(key))continue;directKeys.add(key);
    if(d.rule==="dynamic-sql"&&traceKeys.has(JSON.stringify([d.path,d.line,d.column,"sql"])))continue;
    report.totals[d.severity]++;
    if(retained[d.severity]<MAX_SECURITY_FINDINGS){retained[d.severity]++;traces.push(d);}else report.omitted++;
  }
  const rank={high:0,medium:1,review:2};
  report.omitted+=Math.max(0,traces.length-MAX_SECURITY_FINDINGS);
  report.findings=traces.sort((a,b)=>rank[a.severity]-rank[b.severity]||order(a,b)||a.rule.localeCompare(b.rule)).slice(0,MAX_SECURITY_FINDINGS).map((f,i)=>({...f,id:"sec-"+(i+1)}));
  return report;
}
export function securityTraceSteps(finding: SecurityFinding): SecurityStep[] {
  const steps = finding.steps.map((step, index) => ({
    ...step, label: index === 0 && !finding.omittedSteps ? finding.source?.label ?? step.label : step.label,
  }));
  steps.push({path:finding.path,line:finding.line,column:finding.column,label:finding.label,relation:"sink"});
  return steps;
}

export function* securityCharts(report:SecurityReport):Generator<Flow & {group:string}>{
  let emitted=0;
  for(const f of report.findings){
    if(f.kind!=="trace"||!f.source||!f.steps.length)continue;
    // Each page contains actual adjacent dependency steps. Never join a
    // truncated path directly to the original source.
    const seq=securityTraceSteps(f);
    const per=SECURITY_TRACE_PAGE_EDGES;
    const pageCount=Math.ceil((seq.length-1)/per);
    for(let i=0;i<pageCount;i++){
      if(emitted++>=MAX_SECURITY_CHARTS)return;
      const page=seq.slice(i*per,(i+1)*per+1);
      yield {group:"Security",securityId:f.id,securityPage:i,title:securityRules[f.rule].title+" · "+norm(f.path)+":"+f.line+(pageCount>1?" · "+(i+1)+"/"+pageCount:""),
        nodes:page.map((s,j)=>({label:s.label,path:norm(s.path),line:s.line,kind:j===0?"start":i*per+j===seq.length-1?"error":"action"})),
        edges:page.slice(1).map((s,j)=>({from:j,to:j+1,label:s.relation??"value dependency",dataSite:{path:norm(s.transfer?.path??s.path),line:s.transfer?.line??s.line,column:s.transfer?.column??s.column}}))};
    }
  }
}
