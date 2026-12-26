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

async function parseFile(file: WorkspaceFile, grammar: string): Promise<Flow[]> {
  return withLanguageTree(file, grammar, root => {
    const flows = grammar === "sql" ? sqlFlows(file.content, file.path) :
      treeFlows(root,file.path,file.language);
    if (grammar === "html" || grammar === "xml") flows.push(...scriptFlows(root,file.path));
    if (grammar === "xml") flows.push(...xsltFlows(root,file.path));
    if (structural.has(grammar)) {
      const structure = structureFlow(root,file.path,grammar);
      if (structure) flows.push(structure);
    }
    return flows.slice(0,100);
  });
}

// This pass is HTML-only. Keep the source model, AI prompts, cache identity
// and Project Map independent of parser availability and visual layout.
export async function analyzeLanguageFlows(project: ProjectAnalysis, files: WorkspaceFile[], cancelled: () => boolean, incremental?: { languageFlows(file: WorkspaceFile, parse: () => Promise<Flow[]>): Promise<Flow[]> }) {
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
        analyzed.push({ ...file, flows: await (incremental ? incremental.languageFlows(source, () => parseFile(source, grammar)) : parseFile(source, grammar)) });
        continue;
      } catch (error) {
        console.warn("[DocuMint] Flow analysis unavailable for " + grammar,
          error instanceof Error ? error.name : "Parser error");
        partial = true;
      }
    }
    analyzed.push(file);
  }
  return { project: { ...project, files: analyzed }, partial };
}
