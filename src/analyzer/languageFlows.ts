import {CodeSearchCollector,collectTreeSearch,unavailableCodeSearch,type CodeSearchFacts} from "./codeSearchFacts";
import { analyzeTreeSecurity } from "./treeSecurity";
import { emptySecurity, MAX_DIRECT_SECURITY, type SecurityFacts } from "./securityFacts";
import { analyzeTreeDeadCode } from "./treeDeadCode";
import { deadFacts, deadUnavailable, deadNotApplicable, type DeadFacts } from "./deadCode";
import { analyzeSqlComplexity } from "./sqlComplexity";
import { analyzeTreeComplexity } from "./treeComplexity";
import { notApplicableComplexity, unavailableComplexity, MAX_COMPLEXITY_ROUTINES, type ComplexityFacts } from "./complexity";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Language, Node } from "web-tree-sitter";
import type { WorkspaceFile } from "../types";
import type { ProjectAnalysis } from "./sourceAnalyzer";
import type { Flow } from "./sourceFlows";
import { sqlFlows } from "./sqlFlows";
import { scriptFlows, structureFlow, xsltFlows } from "./structureFlows";
import { treeFlows } from "./treeFlows";

const repomix = new Set(["c", "cpp", "c_sharp", "css", "go", "java", "kotlin", "php",
  "python", "ruby", "rust", "swift"]);
const lumis = new Set(["bash", "graphql", "html", "json", "prisma", "scala", "scss", "sql", "xml", "yaml"]);
const structural = new Set(["css", "graphql", "html", "json", "prisma", "scss", "sql", "xml", "yaml"]);
const cache = new Map<string,Promise<Language>>();
let ready: Promise<void> | undefined;

export async function withLanguageTree<T>(file: WorkspaceFile, grammar: string, read: (root: Node) => T): Promise<T> {
  const load = createRequire(__filename);
  const dist = join(__dirname, "parsers");
  const packaged = existsSync(join(dist, "web-tree-sitter.cjs"));
  const { Parser, Language }: typeof import("web-tree-sitter") =
    load(packaged ? join(dist, "web-tree-sitter.cjs") : "web-tree-sitter");
  await (ready ??= Parser.init());
  if (!cache.has(grammar)) {
    const wasm = "tree-sitter-" + grammar + ".wasm";
    const location = packaged ? join(dist, wasm) : load.resolve(
      (repomix.has(grammar) ? "@repomix/tree-sitter-wasms/out/" : "@lumis-sh/wasm-" + grammar + "/") + wasm);
    cache.set(grammar, Language.load(location));
  }
  const language = await cache.get(grammar)!;
  const parser = new Parser();
  try {
    parser.setLanguage(language);
    const tree = parser.parse(file.content);
    if (!tree) throw new Error("Incomplete syntax tree");
    try { return read(tree.rootNode); } finally { tree.delete(); }
  } finally { parser.delete(); }
}

export interface LanguageAnalysis { flows: Flow[]; complexity: ComplexityFacts; deadCode: DeadFacts; securityFacts:SecurityFacts; searchFacts:CodeSearchFacts }
async function parseFile(file: WorkspaceFile, grammar: string): Promise<LanguageAnalysis> {
  return withLanguageTree(file, grammar, root => {
    const flows = grammar === "sql" ? sqlFlows(file.content, file.path) :
      treeFlows(root,file.path,file.language);
    const scripts: ComplexityFacts[] = [];
    const scriptDead: DeadFacts[] = [];
    const scriptSecurity:SecurityFacts[]=[];
    const scriptSearch:CodeSearchFacts[]=[];
    if (grammar === "html" || grammar === "xml") flows.push(...scriptFlows(root,file.path,scripts,scriptDead,scriptSecurity,scriptSearch));
    if (grammar === "xml") flows.push(...xsltFlows(root,file.path));
    if (structural.has(grammar)) {
      const structure = structureFlow(root,file.path,grammar);
      if (structure) flows.push(structure);
    }
    let complexity: ComplexityFacts;
    if (scripts.length) {
      const routines = scripts.flatMap(s=>s.routines).sort((a,b)=>b.complexity-a.complexity||b.nesting-a.nesting||a.line-b.line);
      const failed = scripts.filter(s=>s.state==="unavailable").length;
      complexity = scripts.every(s=>s.state==="unavailable") ? unavailableComplexity("Embedded script syntax unavailable.") :
        {state:"measured",method:"Embedded Babel AST",routines:routines.slice(0,MAX_COMPLEXITY_ROUTINES),
          omitted:scripts.reduce((n,s)=>n+s.omitted,0)+Math.max(0,routines.length-MAX_COMPLEXITY_ROUTINES),
          ...(failed?{reason:failed+" embedded script(s) could not be measured."}:{})};
    } else if (grammar==="sql") complexity = analyzeSqlComplexity(file.content);
    else if (grammar==="scss") complexity = analyzeTreeComplexity(root,file.language);
    else if (structural.has(grammar)) complexity = notApplicableComplexity("Declarative structure; no executable routine metric.");
    else complexity = analyzeTreeComplexity(root,file.language);
    const deadCode = scriptDead.length ? scriptDead.every(x=>x.state==="unavailable") ?
      deadUnavailable("Embedded script syntax unavailable.") :
      {...deadFacts("Embedded Babel AST",scriptDead.flatMap(x=>x.sites)),reason:"Embedded script reachability only; cross-script references are not inferred."+(scriptDead.some(x=>x.state==="unavailable")?" Some embedded scripts were unavailable.":"")} :
      structural.has(grammar)&&grammar!=="scss" ? deadNotApplicable("Declarative structure or unsupported procedural dialect.") :
      analyzeTreeDeadCode(root,file.language);
    if(scriptDead.length)deadCode.omitted+=scriptDead.reduce((n,x)=>n+x.omitted,0);
    const securityFacts=analyzeTreeSecurity(root,file.path,file.language);
    for(const facts of scriptSecurity){
      securityFacts.direct.push(...facts.direct);
      securityFacts.omitted+=facts.omitted;
    }
    const excess=Math.max(0,securityFacts.direct.length-MAX_DIRECT_SECURITY);
    securityFacts.direct=securityFacts.direct.slice(0,MAX_DIRECT_SECURITY);securityFacts.omitted+=excess;
    if(scriptSecurity.length){
      securityFacts.state="limited";securityFacts.method+=" + embedded Babel AST";
      securityFacts.reason="Literal checks and embedded script direct rules only; no cross-script taint resolution."+
        (scriptSecurity.some(s=>s.state==="unavailable")?" Some scripts could not be parsed.":"");
    }
    const treeSearch=collectTreeSearch(root,complexity.routines),collector=new CodeSearchCollector(complexity.routines);
    for(const facts of [treeSearch,...scriptSearch]){if(facts.state==="measured")for(const [name,line] of facts.sites)collector.add(name,line);collector.facts.omitted+=facts.omitted;}
    const searchFacts=treeSearch.state==="unavailable"?treeSearch:collector.facts;
    if(scriptSearch.some(s=>s.state==="unavailable")||complexity.omitted)searchFacts.partial=true;
    return {flows:flows.slice(0,100),complexity,deadCode,securityFacts,searchFacts};
  });
}

// This pass is HTML-only. Keep the source model, AI prompts, cache identity
// and Project Map independent of parser availability and visual layout.
export async function analyzeLanguageFlows(project: ProjectAnalysis, files: WorkspaceFile[], cancelled: () => boolean, incremental?: { languageFlows(file: WorkspaceFile, parse: () => Promise<LanguageAnalysis>): Promise<LanguageAnalysis> }) {
  const inputs = new Map(files.map(file => [file.path, file]));
  const analyzed = [];
  let partial = false;
  for (const file of project.files) {
    if (analyzed.length && analyzed.length % 16 === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    if (cancelled()) break;
    const source = inputs.get(file.path);
    const grammar = file.language === "csharp" ? "c_sharp" : file.language === "shell" ? "bash" : file.language;
    if (source && (repomix.has(grammar) || lumis.has(grammar))) {
      try {
        analyzed.push({ ...file, ...await (incremental ? incremental.languageFlows(source, () => parseFile(source, grammar)) : parseFile(source, grammar)) });
        continue;
      } catch (error) {
        console.warn("[DocuMint] Flow analysis unavailable for " + grammar,
          error instanceof Error ? error.name : "Parser error");
        partial = true;
        analyzed.push({...file,complexity:unavailableComplexity("Language parser unavailable."),deadCode:deadUnavailable("Language parser unavailable."),securityFacts:emptySecurity("unavailable","Tree-sitter","Language parser unavailable."),searchFacts:unavailableCodeSearch()});
        continue;
      }
    }
    analyzed.push(file);
  }
  return { project: { ...project, files: analyzed }, partial };
}
