import type { DataGraph } from "../analyzer/jsDataFlow";
import type { Flow } from "../analyzer/sourceFlows";
import { normalizeProjectPath } from "./structuralModule";

// Page per owning function, including both ends of cross-file transfers.
export function* dataFlowCharts(graph: DataGraph): Generator<Flow & { group: string }> {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const functions = new Map(graph.functions.map(f => [f.id, f]));
  const isPresentationValue = (id: string) => {
    const node = nodes.get(id);
    return node?.kind === "expression" && /^(?:Literal \(|Opaque JSX(?:Element|Fragment)$)/.test(node.label);
  };
  const owners = new Map<string, DataGraph["edges"]>();
  for (const edge of graph.edges) {
    const from = nodes.get(edge.from), to = nodes.get(edge.to);
    if (!from || !to) continue;
    // Preserve values carried into arguments and bindings. Standalone static
    // markup and literal returns are already visible in source and file notes.
    if (isPresentationValue(edge.from) && to.kind === "return") continue;
    for (const owner of new Set([from.owner, to.owner])) {
      if (!owners.has(owner)) owners.set(owner, []);
      owners.get(owner)!.push(edge);
    }
  }
  for (const [owner, edges] of owners) {
    const fn = functions.get(owner);
    if (!fn) continue;
    // Keep consecutive transfers involving a common variable on the same
    // page where possible, including parameter and return links across files.
    const neighbors = new Map<string, number[]>();
    edges.forEach((edge, index) => {
      for (const id of new Set([edge.from, edge.to])) {
        const incident = neighbors.get(id) ?? [];
        incident.push(index);
        neighbors.set(id, incident);
      }
    });
    const visited = new Set<number>();
    const expanded = new Set<string>();
    const ordered: typeof edges = [];
    edges.forEach((_, start) => {
      if (visited.has(start)) return;
      const queue = [start];
      visited.add(start);
      for (let cursor = 0; cursor < queue.length; cursor++) {
        const edge = edges[queue[cursor]];
        ordered.push(edge);
        for (const id of [edge.from, edge.to]) {
          if (expanded.has(id)) continue;
          expanded.add(id);
          for (const next of neighbors.get(id) ?? []) {
            if (visited.has(next)) continue;
            visited.add(next);
            queue.push(next);
          }
        }
      }
    });
    const salient = (id: string) => nodes.get(id)?.kind !== "expression";
    const incoming = new Set(ordered.filter(edge => salient(edge.from)).map(edge => edge.to));
    const outgoing = new Set(ordered.filter(edge => salient(edge.to)).map(edge => edge.from));
    const overview = ordered.length <= 18 ? ordered : ordered.filter(edge => {
      const from = nodes.get(edge.from)!, to = nodes.get(edge.to)!;
      // Preserve actual edges for named values and transfers. A simple
      // expression stays when it connects two meaningful value nodes.
      return from.owner !== to.owner ||
        salient(edge.from) && (salient(edge.to) || outgoing.has(edge.to)) ||
        salient(edge.to) && incoming.has(edge.from);
    });
    const views = [{ group: "Data flow", sequence: overview }];
    if (overview.length < ordered.length) views.push({ group: "Data flow details", sequence: ordered });
    for (const { group, sequence } of views) for (let offset = 0; offset < sequence.length; offset += 18) {
      const page = sequence.slice(offset, offset + 18);
      const ids = [...new Set(page.flatMap(e => [e.from, e.to]))];
      const index = new Map(ids.map((id, i) => [id, i]));
      yield {
        group, functionId: owner,
        title: fn.name + " · " + normalizeProjectPath(fn.path) + ":" + fn.line +
          (sequence.length > 18 ? " · page " + (offset / 18 + 1) + "/" + Math.ceil(sequence.length / 18) : ""),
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
