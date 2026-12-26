import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import type { Flow, FlowNode } from "../analyzer/sourceFlows";
import { normalizeProjectPath } from "./structuralModule";

type Site = { path: string; line: number; column: number };
type Subject = { id: string; label: string; path: string; line: number };
type Link = { from: string; to: string; label: string; site?: Site };
export type ImpactKind = "file" | "function";
export interface ImpactIndex {
  files: Subject[];
  functions: Subject[];
  fileLinks: Link[];
  callLinks: Link[];
  entries: (Subject & { targets: string[] })[];
}
type Hit = Subject & { distance: number; via?: string; evidence?: Link };

// One compact index for all possible roots. Edges point from dependency to dependent.
export function buildImpactIndex(project: ProjectAnalysis): ImpactIndex {
  const files = project.files.map(f => {
    const path = normalizeProjectPath(f.path);
    return { id: path, label: path, path, line: 1 };
  });
  const fileIds = new Set(files.map(f => f.id));
  const functions = (project.callGraph?.functions ?? []).map(f => ({
    id: f.id, label: f.name, path: normalizeProjectPath(f.path), line: f.line,
  }));
  const fn = new Map(functions.map(f => [f.id, f]));
  const fileLinks = new Map<string, Link>();
  const callLinks: Link[] = [];
  const addFile = (link: Link) => {
    if (link.from === link.to || !fileIds.has(link.from) || !fileIds.has(link.to)) return;
    const key = JSON.stringify([link.from, link.to]);
    if (!fileLinks.has(key) || (!fileLinks.get(key)?.site && link.site)) fileLinks.set(key, link);
  };
  const importSites = new Map<string, Site>();
  for (const file of project.files) {
    const path = normalizeProjectPath(file.path);
    for (const item of file.imports) {
      const key = JSON.stringify([path, item.source]);
      if (!importSites.has(key)) importSites.set(key, { path, line: item.line, column: 1 });
    }
  }
  for (const dep of project.internalDependencies) {
    const to = normalizeProjectPath(dep.from), from = normalizeProjectPath(dep.to);
    addFile({ from, to, label: "import", site: importSites.get(JSON.stringify([to, dep.source])) });
  }
  for (const edge of project.callGraph?.edges ?? []) {
    const caller = fn.get(edge.from), callee = fn.get(edge.to);
    if (!caller || !callee) continue;
    const site = edge.sites[0] && { path: caller.path, ...edge.sites[0] };
    callLinks.push({ from: callee.id, to: caller.id, label: "call", site });
    addFile({ from: callee.path, to: caller.path, label: "call", site });
  }
  const data = new Map((project.dataGraph?.nodes ?? []).map(n => [n.id, n]));
  for (const edge of project.dataGraph?.edges ?? []) {
    if (edge.label !== "import value") continue;
    const a = data.get(edge.from), b = data.get(edge.to);
    if (a && b) addFile({ from: normalizeProjectPath(a.path), to: normalizeProjectPath(b.path),
      label: "import value", site: { ...edge.site, path: normalizeProjectPath(edge.site.path) } });
  }
  return { files, functions, fileLinks: [...fileLinks.values()], callLinks,
    entries: (project.callGraph?.entries ?? []).map(e => ({ id: e.id, label: e.label,
      path: normalizeProjectPath(e.path), line: e.line, targets: e.targets.map(t => t.id) })) };
}

// Kept self-contained so the same tested function can run in the offline reader.
// Multi-source BFS: exact resolved reachability, shortest distance, cycle safe.
// The bounded visual is a shortest-path tree; the lists retain every hit.
export function resolveChangeImpact(index: ImpactIndex, kind: ImpactKind, rootId: string) {
  const files = new Map(index.files.map(f => [f.id, f]));
  const functions = new Map(index.functions.map(f => [f.id, f]));
  const root = (kind === "file" ? files : functions).get(rootId);
  if (!root) return undefined;
  function walk(subjects: Map<string, Subject>, links: Link[], seeds: string[]) {
    const outgoing = new Map<string, Link[]>();
    for (const link of links) {
      if (!outgoing.has(link.from)) outgoing.set(link.from, []);
      outgoing.get(link.from)!.push(link);
    }
    const visited = new Map<string, Hit>();
    const queue: Hit[] = [];
    for (const id of seeds) {
      const subject = subjects.get(id);
      if (!subject || visited.has(id)) continue;
      const hit = { ...subject, distance: 0 };
      visited.set(id, hit); queue.push(hit);
    }
    for (let i = 0; i < queue.length; i++) {
      const parent = queue[i];
      for (const edge of outgoing.get(parent.id) ?? []) {
        const subject = subjects.get(edge.to);
        if (!subject || visited.has(edge.to)) continue;
        const hit = { ...subject, distance: parent.distance + 1, via: parent.id, evidence: edge };
        visited.set(hit.id, hit); queue.push(hit);
      }
    }
    return { visited, queue };
  }
  const calls = walk(functions, index.callLinks, kind === "function" ? [rootId] :
    index.functions.filter(f => f.path === root.path).map(f => f.id));
  const callers = calls.queue.filter(f => f.distance > 0);
  const journeys = index.entries.filter(e => (kind === "file" && e.path === root.path) ||
    e.targets.some(id => calls.visited.has(id)));
  const affectedFiles = new Map<string, Hit>();
  if (kind === "file") {
    for (const f of walk(files, index.fileLinks, [rootId]).queue) affectedFiles.set(f.id, f);
  } else {
    for (const caller of callers) {
      if (caller.path === root.path) continue;
      const file = files.get(caller.path);
      if (file && !affectedFiles.has(file.id)) affectedFiles.set(file.id, { ...file,
        distance: caller.distance, evidence: caller.evidence });
    }
    for (const entry of journeys) {
      const file = files.get(entry.path);
      if (!file || file.path === root.path) continue;
      let distance = Infinity, via = "";
      for (const target of entry.targets) {
        const hit = calls.visited.get(target);
        if (hit && hit.distance + 1 < distance) { distance = hit.distance + 1; via = target; }
      }
      if (!Number.isFinite(distance)) continue;
      const previous = affectedFiles.get(file.id);
      if (!previous || distance < previous.distance) affectedFiles.set(file.id, {
        ...file, distance, evidence: { from: via, to: file.id, label: "entry registration",
          site: { path: entry.path, line: entry.line, column: 1 } },
      });
    }
  }
  affectedFiles.delete(root.path);
  const fileHits = [...affectedFiles.values()].sort((a,b) => a.distance - b.distance);
  const visible = (kind === "file" ? [{ ...root, distance: 0 }, ...fileHits] : calls.queue).slice(0, 24);
  const ids = new Map(visible.map((n,i) => [n.id,i]));
  const nodes: FlowNode[] = visible.map(n => ({ label: n.label, path: n.path, line: n.line,
    kind: n.distance === 0 ? "start" : "action", callId: kind === "function" ? n.id : undefined }));
  const edges: Flow["edges"] = [];
  for (const [to,hit] of visible.entries()) {
    const from = hit.via === undefined ? undefined : ids.get(hit.via);
    if (from !== undefined && hit.evidence) edges.push({ from, to, label: hit.evidence.label, dataSite: hit.evidence.site });
  }
  const layers = new Map<number, number>();
  const positions = visible.map(n => {
    const row = layers.get(n.distance) ?? 0;
    layers.set(n.distance,row+1);
    return { x: n.distance * 286, y: row * 104 };
  });
  const routes = edges.map(e => {
    const a = positions[e.from], b = positions[e.to], mid = (a.x+184+b.x)/2;
    return [{ x:a.x+184,y:a.y+36 },{ x:mid,y:a.y+36 },{ x:mid,y:b.y+36 },{ x:b.x,y:b.y+36 }];
  });
  return { root, files: fileHits, callers, journeys, hidden: (kind === "file" ? fileHits.length : callers.length)+1-visible.length,
    distances: visible.map(n => n.distance),
    chart: { title: root.label, nodes, edges, group: "Change impact" }, layout: { positions, routes } };
}
