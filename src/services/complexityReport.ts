import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import { notApplicableComplexity,type ComplexityFacts } from "../analyzer/complexity";
export interface ComplexityFile extends ComplexityFacts {
  path:string;language:string;maxComplexity:number|null;maxNesting:number|null;maxLines:number|null;
  high:number;routineCount:number;
}
export interface ComplexityReport { files:ComplexityFile[] }
export function buildComplexityReport(project:ProjectAnalysis):ComplexityReport{
  return {files:project.files.map(file=>{
    const facts=file.complexity??notApplicableComplexity("No routine complexity parser available for this file.");
    const r=facts.routines;
    return {...facts,path:file.path,language:file.language,
      maxComplexity:r.length?Math.max(...r.map(x=>x.complexity)):null,
      maxNesting:r.length?Math.max(...r.map(x=>x.nesting)):null,
      maxLines:r.length?Math.max(...r.map(x=>x.lines)):null,
      high:r.filter(x=>x.complexity>=11).length,routineCount:r.length+facts.omitted};
  }).sort((a,b)=>(b.maxComplexity??-1)-(a.maxComplexity??-1)||a.path.localeCompare(b.path))};
}
