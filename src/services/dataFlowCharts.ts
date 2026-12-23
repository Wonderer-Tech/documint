import type { DataGraph } from "../analyzer/jsDataFlow";
import type { Flow } from "../analyzer/sourceFlows";
import { normalizeProjectPath } from "./structuralModule";

// Page per owning function, including both ends of cross-file transfers.
export function* dataFlowCharts(graph: DataGraph): Generator<Flow & { group: string }> {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const functions = new Map(graph.functions.map(f => [f.id, f]));
  const owners = new Map<string, DataGraph["edges"]>();
  for (const edge of graph.edges) {
    const from = nodes.get(edge.from), to = nodes.get(edge.to);
    if (!from || !to) continue;
    for (const owner of new Set([from.owner, to.owner])) {
      if (!owners.has(owner)) owners.set(owner, []);
      owners.get(owner)!.push(edge);
    }
  }
  for (const [owner, edges] of owners) {
    const fn = functions.get(owner);
    if (!fn) continue;
    for (let offset = 0; offset < edges.length; offset += 12) {
      const page = edges.slice(offset, offset + 12);
      const ids = [...new Set(page.flatMap(e => [e.from, e.to]))];
      const index = new Map(ids.map((id, i) => [id, i]));
      yield {
        group: "Data flow", functionId: owner,
        title: fn.name + " · " + normalizeProjectPath(fn.path) + ":" + fn.line +
          (edges.length > 12 ? " · page " + (offset / 12 + 1) + "/" + Math.ceil(edges.length / 12) : ""),
        nodes: ids.map(id => {
          const n = nodes.get(id)!;
          return { label: n.label, path: normalizeProjectPath(n.path), line: n.line, dataId: id,
            dataKind: n.kind, kind: n.kind === "parameter" ? "start" : n.kind === "return" ? "end" : "action" };
        }),
        edges: page.map(e => ({ from: index.get(e.from)!, to: index.get(e.to)!, label: e.label,
          dataSite: { ...e.site, path: normalizeProjectPath(e.site.path) } })),
      };
    }
  }
}
