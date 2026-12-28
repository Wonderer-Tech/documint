import type { CallGraph, JourneyEntry } from "../analyzer/jsCallGraph";
import type { Flow, FlowNode, FlowEdge } from "../analyzer/sourceFlows";
import { normalizeProjectPath } from "./structuralModule";


const MAX_NODES = 24;
const MAX_EDGES = 36;
const priority: Record<JourneyEntry["kind"], number> = { route: 0, jsx: 1, dom: 1, module: 2, export: 3 };

const businessEntry = (entry: JourneyEntry) =>
  entry.label === "Form action" || entry.label === "JSX onSubmit" || entry.label === "DOM submit";

const entryPriority = (entry: JourneyEntry) => businessEntry(entry) ? -1 : priority[entry.kind];

// A journey is a rooted, bounded reachable call graph, not an ordered trace.
// Recursion/back edges remain real edges; unresolved boundaries never become
// invented functions. Each node links to its exact control/data/call chart.
export function* featureJourneyCharts(graph: CallGraph): Generator<Flow & { group: string }> {
  const functions = new Map(graph.functions.map(fn => [fn.id, fn]));
  const outgoing = new Map<string, CallGraph["edges"]>();
  for (const edge of graph.edges) {
    if (!functions.has(edge.from) || !functions.has(edge.to)) continue;
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from)!.push(edge);
  }
  const entries = [...graph.entries].sort((a, b) => entryPriority(a) - entryPriority(b) ||
    a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column || a.id.localeCompare(b.id));
  for (const entry of entries) {
    const nodes: FlowNode[] = [{
      label: entry.label, path: normalizeProjectPath(entry.path), line: entry.line, kind: "start",
      journeyUnresolved: entry.unresolved,
    }];
    const edges: FlowEdge[] = [];
    const index = new Map<string, number>();
    const queue: string[] = [];
    let limited = false;
    const add = (id: string): number | undefined => {
      const known = index.get(id);
      if (known !== undefined) return known;
      const fn = functions.get(id);
      if (!fn) return;
      if (nodes.length >= MAX_NODES) { limited = true; return; }
      const next = nodes.length;
      index.set(id, next);
      queue.push(id);
      nodes.push({ label: fn.name, callId: id, path: normalizeProjectPath(fn.path), line: fn.line,
        kind: "action", journeyUnresolved: graph.unresolvedByCaller[id] ?? 0 });
      return next;
    };
    const targets = new Map<string, string[]>();
    for (const t of entry.targets) {
      if (!targets.has(t.id)) targets.set(t.id, []);
      targets.get(t.id)!.push(t.label);
    }
    for (const [id, labels] of targets) {
      if (edges.length >= MAX_EDGES) { limited = true; break; }
      const to = add(id);
      if (to === undefined) continue;
      edges.push({ from: 0, to, label: labels.slice(0, 3).join(", ") + (labels.length > 3 ? " +" + (labels.length - 3) : ""), callSites: [{ line: entry.line, column: entry.column }] });
    }
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor], from = index.get(id)!;
      for (const edge of outgoing.get(id) ?? []) {
        if (edges.length >= MAX_EDGES) { limited = true; break; }
        const to = add(edge.to);
        if (to === undefined) continue;
        edges.push({ from, to, label: edge.sites.every(site=>site.render) ? "renders · L"+edge.sites[0].line : edge.sites.length === 1 ? "call · L" + edge.sites[0].line :
          "calls ×" + edge.sites.length, callSites: edge.sites.map(({ line, column }) => ({ line, column })) });
      }
    }
    if (!edges.length) continue;
    const names = [...targets.keys()].map(id => functions.get(id)?.name).filter(Boolean).slice(0, 4);
    yield {
      group: businessEntry(entry) ? "Business workflow" : "Feature journey",
      title: entry.label + (names.length ? " → " + names.join(", ") : "") +
        " · " + normalizeProjectPath(entry.path) + ":" + entry.line +
        (limited ? " · bounded preview" : ""),
      nodes, edges, journeyLimited: limited, journeyId: entry.id,
    };
  }
}
