import {availableParallelism} from "node:os";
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
import { frameworkCharts } from "./frameworkCharts";
import { featureJourneyCharts } from "./featureJourneyCharts";
import { dataFlowCharts } from "./dataFlowCharts";
import { callGraphCharts } from "./callGraphCharts";
import { buildCircularDependencyReport, circularDependencyCharts, type CycleReport } from "./circularDependencyReport";
import { analyzeLanguageFlows } from "../analyzer/languageFlows";
import type { WorkspaceFile } from "../types";
import {startD2} from "./d2Process";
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

type Engine = Pick<D2, "compile" | "dispose">;
function bounded<T>(work: Promise<T>, ms: number, cancelled?: () => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop(new Error("D2 timeout")), ms);
    const poll = cancelled ? setInterval(() => {
      if (cancelled()) stop(new Error("Cancelled"));
    }, 150) : undefined;
    function clear() { clearTimeout(timer); clearInterval(poll); }
    function stop(error: unknown) { clear(); reject(error); }
    work.then(value => { clear(); resolve(value); }, stop);
  });
}

class D2LayoutError extends Error {}

async function compileLayout(engine: Engine, source: string, flow: Flow): Promise<Layout> {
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

export type FlowBuildProgress =
  | { stage: "analysis"; message: string }
  | { stage: "layouts"; completed: number; total: number; compiled: number; reused: number; message: string };

export async function buildFlowReport(project: ProjectAnalysis, cancelled = () => false, files: WorkspaceFile[] = [], incremental?: IncrementalDocumentation, coverage?:CoverageInputs,architecture?:ArchitectureInputs, onProgress?: (progress: FlowBuildProgress) => void, options?: {create: () => Engine; timeoutMs: number}, parallelism = 1): Promise<FlowReport> {
  const report: FlowReport = { charts: [], layouts: [], partial: false, impact: buildImpactIndex(project) };
  const cache = new Map<string, number>();
  const engines = new Map<number, Engine>();
  const shutdown = async (lane: number) => {
    const current = engines.get(lane);
    engines.delete(lane);
    if (current) await bounded(current.dispose(), 500).catch(() => {});
  };
  try {
    const stage = (message: string) => onProgress?.({ stage: "analysis", message });
    stage("Analyzing API endpoints and database relationships...");
    const api = await buildApiExplorer(project, files, cancelled, incremental);
    report.api = api;
    report.database = await buildDatabaseEr(files, cancelled, incremental);
    if (cancelled()) return { ...report, partial: true };
    stage("Analyzing function flows and source evidence...");
    const analysis = await analyzeLanguageFlows(project, files, cancelled, incremental);
    report.partial = analysis.partial;
    if (cancelled()) return { ...report, partial: true };
    stage("Building code search, complexity, security and coverage reports...");
    report.codeSearch=buildCodeSearchIndex(analysis.project,api,report.database,cancelled);
    report.complexity = buildComplexityReport(analysis.project);
    report.deadCode = buildDeadCodeReport(analysis.project);
    report.cycles = buildCircularDependencyReport(project);
    report.security=buildSecurityReport(analysis.project);
    report.coverage=await buildCoverageReport(analysis.project,files,coverage,cancelled);
    if (cancelled()) return { ...report, partial: true };
    stage("Comparing Git architecture snapshots...");
    report.architectureComparison=buildArchitectureReport(architecture,cancelled);

    function* charts() {
      yield* circularDependencyCharts(report.cycles!);
      yield* securityCharts(report.security!);
      yield* coverageCharts(report.coverage!);
      yield* architectureComparisonCharts(report.architectureComparison);
      yield* frameworkCharts(analysis.project,api,report.database?.mongoOperations);
      yield* projectCharts(analysis.project);
      yield* databaseErCharts(report.database!);
    }
    if (cancelled()) return { ...report, partial: true };
    stage("Preparing diagram inventory...");
    const inventory = [...charts()];
    let completed = 0, compiled = 0, reused = 0, lastProgress = 0;
    const layoutProgress = (force = false) => {
      const now = Date.now();
      if (force || now - lastProgress >= 1000) {
        lastProgress = now;
        onProgress?.({ stage: "layouts", completed, total: inventory.length, compiled, reused,
          message: `Building D2 diagrams: ${completed} / ${inventory.length} (${compiled} compiled, ${reused} reused)...` });
      }
    };
    layoutProgress(true);
    // Assign indices in source order before any asynchronous compilation.
    // Duplicate topologies share one job, even while the first is in flight.
    const jobs: {source: string; index: number; layout: number; copies: number; geometry?: Layout}[] = [];
    const indices: number[] = [];
    for (const [index, chart] of inventory.entries()) {
      if (index % 64 === 0) await new Promise<void>(resolve => setImmediate(resolve));
      if (cancelled()) return { ...report, partial: true };
      const source = topology(chart);
      let layout = cache.get(source);
      if (layout === undefined) {
        layout = jobs.length;
        cache.set(source, layout);
        jobs.push({source, index, layout, copies: 0,
          geometry: incremental?.getLayout(source, chart.nodes.length, chart.edges.length)});
      }
      jobs[layout].copies++;
      indices.push(layout);
    }
    const pending = jobs.filter(job => !job.geometry);
    completed = reused = jobs.reduce((n, job) => n + (job.geometry ? job.copies : 0), 0);
    let cursor = 0, stopped = false;
    const run = async (lane: number) => {
      while (!stopped && !cancelled() && cursor < pending.length) {
        const job = pending[cursor++];
        const chart = inventory[job.index];
        for (let attempt = 0; attempt < 2; attempt++) {
          if (stopped || cancelled()) return;
          try {
            let engine = engines.get(lane);
            if (!engine) {
              const bundled = join(__dirname, "d2/d2-process.cjs");
              engine = options ? options.create() :
                startD2(existsSync(bundled) ? bundled : join(__dirname, "../dist/d2/d2-process.cjs"));
              engines.set(lane, engine);
            }
            job.geometry = await bounded(compileLayout(engine, job.source, chart),
              options?.timeoutMs ?? 10000, () => stopped || cancelled());
            break;
          } catch (error) {
            await shutdown(lane);
            if (stopped || cancelled()) return;
            const reason = error instanceof Error ? error.message.slice(0,240) : "unknown worker failure";
            const message = `D2 layout ${job.index+1}/${inventory.length} (${chart.group}): ${reason}`;
            if (attempt) throw new D2LayoutError(message);
            onProgress?.({stage:"layouts", completed, total:inventory.length, compiled, reused,
              message:message + ". Restarting D2 process..."});
          }
        }
        if (stopped || cancelled()) return;
        compiled++;
        reused += job.copies - 1;
        completed += job.copies;
        layoutProgress();
      }
    };
    const lanes = Math.min(Math.max(1, availableParallelism()-1), 4, parallelism, Math.ceil(pending.length / 64));
    try {
      await Promise.all(Array.from({length: lanes}, (_, lane) => run(lane)));
    } finally {
      stopped = true;
    }
    if (cancelled()) return { ...report, partial: true };
    for (const job of jobs) {
      if (!job.geometry) throw new D2LayoutError("Missing D2 geometry");
      report.layouts.push(job.geometry);
    }
    for (const job of pending) incremental?.setLayout(job.source, job.geometry!);
    report.charts = inventory.map((chart, i) => ({ ...chart, layout: indices[i] }));
    if (cancelled()) report.partial = true;
    layoutProgress(true);
  } catch (error) {
    if (error instanceof D2LayoutError) throw error;
    report.partial = true;
  } finally {
    await Promise.all([...engines.keys()].map(shutdown));
  }
  return report;
}
