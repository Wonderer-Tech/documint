// Static, AST-derived control metrics. Not a security or bug probability score.
export type DecisionKind = "branch" | "loop" | "case" | "catch" | "short-circuit";
export interface ComplexitySite { line:number; kind:DecisionKind; count:number }
export interface RoutineComplexity {
  name:string; kind:"routine"|"module"; line:number; column:number; endLine:number;
  complexity:number; nesting:number; lines:number;
  counts:Record<DecisionKind,number>; sites:ComplexitySite[]; omittedSites:number;
}
export interface ComplexityFacts {
  state:"measured"|"not-applicable"|"unavailable";
  routines:RoutineComplexity[]; omitted:number; method?:string; reason?:string;
}
export const MAX_COMPLEXITY_ROUTINES=500;
export const MAX_COMPLEXITY_SITES=80;
export const unavailableComplexity=(reason:string):ComplexityFacts=>({state:"unavailable",routines:[],omitted:0,reason});
export const notApplicableComplexity=(reason:string):ComplexityFacts=>({state:"not-applicable",routines:[],omitted:0,reason});
export function safeRoutineName(value:string|undefined,fallback="Anonymous routine"):string {
  return value&&/^[\p{L}_$][\p{L}\p{N}_$.:!?~ -]{0,119}$/u.test(value)?value:fallback;
}
export class ComplexityAccumulator {
  readonly result:RoutineComplexity;
  private sites=new Map<string,ComplexitySite>();
  constructor(name:string,kind:RoutineComplexity["kind"],line:number,column:number,endLine:number){
    this.result={name,kind,line,column,endLine,lines:Math.max(1,endLine-line+1),complexity:1,nesting:0,
      counts:{branch:0,loop:0,case:0,catch:0,"short-circuit":0},sites:[],omittedSites:0};
  }
  add(kind:DecisionKind,line:number,count=1){
    this.result.complexity+=count;this.result.counts[kind]+=count;
    const key=kind+":"+line,existing=this.sites.get(key);
    if(existing){existing.count+=count;return;}
    if(this.sites.size>=MAX_COMPLEXITY_SITES){this.result.omittedSites+=count;return;}
    const site={line,kind,count};this.sites.set(key,site);this.result.sites.push(site);
  }
  depth(n:number){this.result.nesting=Math.max(this.result.nesting,n);}
  finish(){this.result.sites.sort((a,b)=>a.line-b.line||a.kind.localeCompare(b.kind));return this.result;}
}
export function collectComplexityMetrics(method:string,all:ComplexityAccumulator[]):ComplexityFacts{
  const routines=all.map(a=>a.finish()).filter(r=>r.kind==="routine"||r.complexity>1);
  // Preserve the highest-complexity routines when the safety cap is hit.
  const ordered=routines.sort((a,b)=>b.complexity-a.complexity||b.nesting-a.nesting||a.line-b.line||a.column-b.column);
  return {state:"measured",method,routines:ordered.slice(0,MAX_COMPLEXITY_ROUTINES),omitted:Math.max(0,ordered.length-MAX_COMPLEXITY_ROUTINES)};
}
