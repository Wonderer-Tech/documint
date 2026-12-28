import type { CallGraph } from "../analyzer/jsCallGraph";
import type { Flow } from "../analyzer/sourceFlows";
import { normalizeProjectPath } from "./structuralModule";

// Each focal function has incoming and outgoing edges; high fan-out is
// paginated without silently discarding callers or callees.
export function* callGraphCharts(graph: CallGraph): Generator<Flow & { group: string }> {
  const functions = new Map(graph.functions.map(f => [f.id, f]));
  const incident = new Map<string, CallGraph["edges"]>();
  for (const edge of graph.edges) {
    for (const id of new Set([edge.from, edge.to])) {
      if (!incident.has(id)) incident.set(id, []);
      incident.get(id)!.push(edge);
    }
  }
  for (const [focus, edges] of incident) {
    const fn = functions.get(focus)!;
    for (let offset = 0; offset < edges.length; offset += 12) {
      const page = edges.slice(offset, offset + 12);
      const visible = [...new Set([focus, ...page.flatMap(e => [e.from, e.to])])];
      const indices = new Map(visible.map((id, index) => [id, index]));
      yield {
        group: "Calls", functionId: focus,
        title: fn.name + " · " + normalizeProjectPath(fn.path) + ":" + fn.line +
          (edges.length > 12 ? " · page " + (offset / 12 + 1) + "/" + Math.ceil(edges.length / 12) : ""),
        nodes: visible.map(id => {
          const node = functions.get(id)!;
          return { label: node.name, path: normalizeProjectPath(node.path), line: node.line,
            kind: id === focus ? "start" : "action", callId: id };
        }),
        edges: page.map(e => ({ from: indices.get(e.from)!, to: indices.get(e.to)!,
          label: e.sites.every(s=>s.render) ? "renders · L"+e.sites[0].line : e.sites.length === 1 ? "calls · L" + e.sites[0].line : "calls ×" + e.sites.length,
          callSites: e.sites.map(({ line, column }) => ({ line, column })) })),
      };
    }
  }
}
