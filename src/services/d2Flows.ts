import {buildCodeSearchIndex,type CodeSearchIndex} from "./codeSearch";
import {buildArchitectureReport,architectureComparisonCharts,type ArchitectureReport} from "./architectureReport";
import type {ArchitectureInputs} from "./architectureInputs";
import {buildCoverageReport,coverageCharts,type CoverageInputs,type CoverageReport} from "./coverageReport";
import { buildSecurityReport, securityCharts, type SecurityReport } from "./securityReport";
import { buildDeadCodeReport, type DeadCodeReport } from "./deadCodeReport";
import { buildComplexityReport, type ComplexityReport } from "./complexityReport";
import { buildDatabaseEr, databaseErCharts, type DatabaseEr } from "./databaseEr";
import { buildApiExplorer, type ApiExplorer } from "./apiExplorer";
import type { IncrementalDocumentation } from "./incrementalDocumentation";
import { buildImpactIndex, type ImpactIndex } from "./changeImpact";
import { featureJourneyCharts, MAX_JOURNEYS } from "./featureJourneyCharts";
import { dataFlowCharts } from "./dataFlowCharts";
import { callGraphCharts } from "./callGraphCharts";
import { buildCircularDependencyReport, circularDependencyCharts, type CycleReport } from "./circularDependencyReport";
import { analyzeLanguageFlows } from "../analyzer/languageFlows";
import type { WorkspaceFile } from "../types";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { D2 } from "@d2lang/d2";
import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import type { Flow, FlowNode } from "../analyzer/sourceFlows";
import { structuralModuleName, normalizeProjectPath } from "./structuralModule";

type Point = { x: number; y: number };
interface Layout { positions: Point[]; routes: Point[][] }
export interface FlowReport {
  charts: (Flow & { group: string; layout: number })[];
  layouts: Layout[];
  partial: boolean;
  impact?: ImpactIndex;
  journeyOmitted?: number;
  api?: ApiExplorer;
  database?: DatabaseEr;
  history?: import("./gitHistory").GitHistory;
  complexity?: ComplexityReport;
  deadCode?: DeadCodeReport;
  cycles?: CycleReport;
  security?:SecurityReport;
  coverage?:CoverageReport;
  architectureComparison?:ArchitectureReport;
  codeSearch?:CodeSearchIndex;
}

function* projectCharts(project: ProjectAnalysis): Generator<Flow & { group: string }> {
  const paths = new Set(project.files.map(f => normalizeProjectPath(f.path)));
  const imports = new Map<string, Set<string>>();
  for (const dependency of project.internalDependencies) {
    const from = normalizeProjectPath(dependency.from), to = normalizeProjectPath(dependency.to);
    if (!paths.has(from) || !paths.has(to)) continue;
    if (!imports.has(from)) imports.set(from, new Set());
    imports.get(from)!.add(to);
  }
  const ordered = [...new Set([...project.entryPoints.map(normalizeProjectPath).filter(p => paths.has(p)), ...imports.keys(), ...paths])];
  const fileNode = (path: string, label: string, line = 1): FlowNode => ({
    label, path, line, kind: "action",
  });
  // Use only resolved edges. A dependency walk is not runtime order.
  const modules = new Map<string, string>();
  for (const path of ordered) {
    const name = structuralModuleName(path);
    if (!modules.has(name)) modules.set(name, path);
  }
  if (modules.size > 1) {
    const names = Array.from(modules.keys()).slice(0, 12);
    const links = new Set<string>();
    const edges = [];
    for (const [from, targets] of imports) {
      const a = names.indexOf(structuralModuleName(from));
      for (const to of targets) {
        const b = names.indexOf(structuralModuleName(to));
        const key = a + "-" + b;
        if (a < 0 || b < 0 || a === b || links.has(key)) continue;
        links.add(key);
        edges.push({ from: a, to: b, label: "" });
      }
    }
    yield { group: "Architecture", title: "Modules · " + names.length + " of " + modules.size,
      nodes: names.map(name => fileNode(modules.get(name)!, name)), edges };
  }
  for (let i = 0; i < ordered.length; i += 10) {
    const page = ordered.slice(i, i + 10);
    const nodes = page.map(path => fileNode(path, path.split("/").pop()!));
    const edges = page.flatMap((path, from) => page.flatMap((to, index) =>
      imports.get(path)?.has(to) ? [{ from, to: index, label: "" }] : []));
    yield { group: "Project files", title: "Files " + (i + 1) + "–" + (i + page.length) + " of " + ordered.length, nodes, edges };
  }
  for (const [path, targets] of imports) {
    const deps = Array.from(targets);
    for (let i = 0; i < deps.length; i += 8) {
      const nodes = [path, ...deps.slice(i, i + 8)].map(p => fileNode(p, p.split("/").pop()!));
      yield { group: "Imports", title: path + (deps.length > 8 ? " · " + (i / 8 + 1) : ""), nodes,
        edges: nodes.slice(1).map((_, j) => ({ from: 0, to: j + 1, label: "" })) };
    }
  }
  for (const file of project.files) {
    for (let i = 0; !file.flows?.length && i < file.symbols.length; i += 10) {
      const nodes = file.symbols.slice(i, i + 10).map(s => fileNode(file.path, s.name, s.line));
      yield { group: "Symbols", title: file.path + " · " + (i+1) + "–" + (i+nodes.length) + " of " + file.symbols.length, nodes, edges: [] };
    }
    for (const flow of file.flows ?? []) yield { ...flow, group: flow.structure ? "Structure" : "Execution",
      nodes: flow.nodes.map(n => ({ ...n, path: normalizeProjectPath(n.path) })) };
  }
  if (project.callGraph) yield* callGraphCharts(project.callGraph);
  if (project.dataGraph) yield* dataFlowCharts(project.dataGraph);
  if (project.callGraph) yield* featureJourneyCharts(project.callGraph);
}

// Only generated integers reach D2. Labels are rendered as text in the reader.
// Equal topologies share one compiled layout, including across unrelated files.
function topology(flow: Flow) {
  return ["direction: right", ...flow.nodes.map((_, i) => 'n' + i + ': "" {width: 184; height: 72}'),
    ...flow.edges.map(e => "n" + e.from + " -> n" + e.to)].join("\n");
}

async function compileLayout(engine: D2, source: string, flow: Flow): Promise<Layout> {
  const { diagram } = await engine.compile(source);
  const positions = flow.nodes.map((_, i) => diagram.shapes.find(s => s.id === "n" + i)!.pos);
  const connections = [...(diagram.connections ?? [])];
  const routes = flow.edges.map(e => {
    const i = connections.findIndex(c => c.src === "n" + e.from && c.dst === "n" + e.to);
    if (i < 0) throw new Error("Missing D2 connection");
    return connections.splice(i, 1)[0].route.map(p => ({ x: p.x, y: p.y }));
  });
  return { positions, routes };
}

export async function buildFlowReport(project: ProjectAnalysis, cancelled = () => false, files: WorkspaceFile[] = [], incremental?: IncrementalDocumentation, coverage?:CoverageInputs,architecture?:ArchitectureInputs): Promise<FlowReport> {
  const report: FlowReport = { charts: [], layouts: [], partial: false, impact: buildImpactIndex(project) };
  const cache = new Map<string, number>();
  let engine: D2 | undefined;
  try {
    const api = await buildApiExplorer(project, files, cancelled, incremental);
    report.api = api;
    report.database = await buildDatabaseEr(files, cancelled, incremental);
    const analysis = await analyzeLanguageFlows(project, files, cancelled, incremental);
    report.partial = analysis.partial;
    report.codeSearch=buildCodeSearchIndex(analysis.project,api,report.database,cancelled);
    report.complexity = buildComplexityReport(analysis.project);
    report.deadCode = buildDeadCodeReport(analysis.project);
    report.cycles = buildCircularDependencyReport(project);
    report.security=buildSecurityReport(analysis.project);
    report.coverage=await buildCoverageReport(analysis.project,files,coverage,cancelled);
    report.architectureComparison=buildArchitectureReport(architecture,cancelled);
    const omitted = Math.max(0, (analysis.project.callGraph?.entries.length ?? 0) - MAX_JOURNEYS);
    if (omitted) report.journeyOmitted = omitted;
    function* charts() {
      yield* circularDependencyCharts(report.cycles!);
      yield* securityCharts(report.security!);
      yield* coverageCharts(report.coverage!);
      yield* architectureComparisonCharts(report.architectureComparison);
      yield* projectCharts(analysis.project);
      yield* databaseErCharts(report.database!);
    }
    for (const chart of charts()) {
      if (cancelled()) break;
      const source = topology(chart);
      let layout = cache.get(source);
      if (layout === undefined) {
        try {
          let geometry = incremental?.getLayout(source, chart.nodes.length, chart.edges.length);
          if (!geometry) {
            if (!engine) {
              const bundled = join(__dirname, "d2/dist/node-cjs/index.js");
              const runtime: typeof import("@d2lang/d2") = createRequire(__filename)(
                existsSync(bundled) ? bundled : "@d2lang/d2");
              engine = new runtime.D2();
            }
            geometry = await compileLayout(engine, source, chart);
            incremental?.setLayout(source, geometry);
          }
          layout = report.layouts.push(geometry) - 1;
          cache.set(source, layout);
        } catch {
          report.partial = true;
          if (!report.layouts.length) break;
          continue;
        }
      }
      report.charts.push({ ...chart, layout });
    }
  } catch {
    report.partial = true;
  } finally {
    await engine?.dispose().catch(() => {});
  }
  return report;
}
