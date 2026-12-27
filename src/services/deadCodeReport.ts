import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import { deadNotApplicable, MAX_DEAD_SITES, type DeadSite, type DeadFacts } from "../analyzer/deadCode";
import { relativeModulePath } from "../analyzer/jsModuleResolution";

export interface DeadCodeFile {
  path:string; language:string; state:DeadFacts["state"]; method:string; reason?:string; sites:DeadSite[]; omitted:number;
}
export interface DeadCodeReport { files:DeadCodeFile[]; exportChecksSuppressed:boolean }
export function buildDeadCodeReport(project:ProjectAnalysis):DeadCodeReport{
  const normalize=(s:string)=>s.replace(/\\/g,"/");
  const paths=new Set(project.files.map(f=>normalize(f.path)));
  const parsed=new Set(project.files.filter(f=>f.deadCode?.exports).map(f=>normalize(f.path)));
  const actions=new Set(project.callGraph?.functions.filter(f=>f.serverAction).map(f=>f.id));
  const usage=new Map<string,Set<string>>();
  const all=new Set<string>();
  // Dynamic module loaders have unknown targets. Suppress export candidates
  // rather than pretending a missing static import proves non-use.
  const exportChecksSuppressed=project.files.some(f=>f.deadCode?.dynamicImports);
  for(const f of project.files)for(const use of f.deadCode?.imports??[]){
    const path=relativeModulePath(normalize(f.path),use.source,paths,parsed, project.aliases);
    if(!path)continue;
    if(use.name===undefined)all.add(path);
    else{
      if(!usage.has(path))usage.set(path,new Set());
      usage.get(path)!.add(use.name);
    }
  }
  return {exportChecksSuppressed,files:project.files.map(f=>{
    const facts=f.deadCode??deadNotApplicable("No dead-code parser available for this file.");
    const path=normalize(f.path),sites=[...facts.sites];
    if(!exportChecksSuppressed&&!all.has(path)){
      for(const e of facts.exports??[]){
        if(/^(?:src\/)?app\/(?:.*\/)?route\.[jt]sx?$/.test(path) && /^(GET|POST|HEAD|PUT|PATCH|DELETE|OPTIONS)$/.test(e.name))continue;
        if(/^(?:src\/)?app\/(?:.*\/)?(page|layout|loading|error|not-found|template)\.[jt]sx?$/.test(path)&&e.name==="default")continue;
        const app=/(^|\/)app\/(?:.*\/)?(?:page|layout|route|template|default|loading|error|global-error|not-found|sitemap|robots|manifest|icon|opengraph-image|twitter-image)\.[jt]sx?$/.test(path);
        if(app && /^(default|generateMetadata|metadata|generateViewport|viewport|generateStaticParams|dynamic|dynamicParams|revalidate|fetchCache|runtime|preferredRegion|maxDuration|experimental_ppr)$/.test(e.name))continue;
        if(/^(src\/)?pages\/.*\.[jt]sx?$/.test(path)&&/^(default|getServerSideProps|getStaticProps|getStaticPaths|config|getInitialProps|reportWebVitals)$/.test(e.name))continue;
        if(/^(src\/)?(middleware|proxy|instrumentation)\.[jt]s$/.test(path)&&/^(default|middleware|proxy|config|register|onRequestError)$/.test(e.name))continue;
        if(f.callFacts?.exports.some(x=>x.name===e.name&&x.target&&"id" in x.target&&actions.has(x.target.id)))continue;
        if(usage.get(path)?.has(e.name))continue;
        sites.push({...e,kind:"unobserved-export",reason:"No matching static import or re-export found in the scanned selection. Public APIs, framework conventions and external consumers may use this export."});
      }
    }
    sites.sort((a,b)=>Number(b.kind==="unreachable")-Number(a.kind==="unreachable")||a.line-b.line||a.column-b.column);
    return {path:f.path,language:f.language,state:facts.state,method:facts.method,reason:facts.reason,
      sites:sites.slice(0,MAX_DEAD_SITES),omitted:facts.omitted+Math.max(0,sites.length-MAX_DEAD_SITES)};
  }).sort((a,b)=>b.sites.length-a.sites.length||a.path.localeCompare(b.path))};
}
