import type {
  LocalDocumentationFile,
  LocalDocumentationModel,
} from "./localDocumentationModel";

/** Limits apply before rendering the source map. */
export const MIND_MAP_LIMITS = {
  localNodes: 600,
  labelCharacters: 120,
  descriptionCharacters: 1000,
} as const;


/** Human-readable labels are derived from observed paths, not guessed product titles. */
export function mindMapFileDisplayName(path: string): string {
  const parts = path.split("/");
  const filename = parts.pop() || path;
  const stem = filename.replace(/\.(?:[cm]?[jt]sx?|vue|svelte|mdx?)$/i, "");
  if (stem === filename) return filename;
  const appIndex = parts.indexOf("app");
  const pagesIndex = parts.indexOf("pages");
  const isRouteFile = /^(?:page|index|\+page)$/i.test(stem);
  const humanize = (segment: string) => segment
    .replace(/^\[\[?|\]\]?$/g, "")
    .replace(/^\.\.\./, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase("en-US"))
    .replace(/\bId\b/g, "ID")
    .replace(/\bApi\b/g, "API")
    .replace(/\bUi\b/g, "UI");
  const routeParts = (segments: string[]) => segments
    .filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith("@"))
    .map(humanize).filter(Boolean);
  if (appIndex >= 0 && isRouteFile && /^(?:page|\+page)$/i.test(stem)) {
    return routeParts(parts.slice(appIndex + 1)).join(" / ") || "Home";
  }
  if (pagesIndex >= 0 && !parts.slice(pagesIndex + 1).includes("api") && !stem.startsWith("_")) {
    const segments = parts.slice(pagesIndex + 1);
    if (!isRouteFile) segments.push(stem);
    return routeParts(segments).join(" / ") || "Home";
  }
  if (isRouteFile && /^(?:page|\+page)$/i.test(stem)) {
    return routeParts(parts.slice(-1)).join(" / ") || "Page";
  }
  return filename;
}

export interface MindMapSource {
  path: string;
  symbol?: string;
  line?: number;
}

export interface MindMapNode {
  id: string;
  label: string;
  description?: string;
  kind: "project" | "group" | "module" | "file";
  /** Full source module size, including files outside the bounded canvas. */
  fileCount?: number;
  provenance: "source";
  sources: MindMapSource[];
  children: MindMapNode[];
}

export interface MindMapTree {
  root: MindMapNode;
  nodeCount: number;
  mappedFileCount: number;
  omittedFileCount: number;
}

export interface MindMapFile {
  path: string;
  displayName?: string;
  language: string;
  lineCount: number;
  entryPoint: boolean;
  description?: { text: string; source: string };
  symbols: { name: string; kind: string; line: number; exported: boolean }[];
  uses: string[];
  usedBy: string[];
}

export interface MindMapData {
  version: 1;
  projectName: string;
  local: MindMapTree;
  files: MindMapFile[];
  notice?: string;
}

/**
 * Derives an offline source view from the canonical model. The bounded canvas
 * samples files across modules; its complete evidence index is retained so a
 * reader can inspect and search files that do not fit on the canvas.
 */
export function buildLocalMindMap(model: LocalDocumentationModel): MindMapData {
  const files = [...model.files].sort((a, b) => compareText(a.path, b.path));
  const byModule = new Map<string, LocalDocumentationFile[]>();
  for (const file of files) {
    const group = byModule.get(file.module) ?? [];
    group.push(file);
    byModule.set(file.module, group);
  }
  const modules = Array.from(byModule, ([name, members]) => ({
    name,
    members: members.sort(comparePriority),
    selected: [] as LocalDocumentationFile[],
  })).sort((a, b) =>
    Number(b.members.some((file) => file.entryPoint)) -
      Number(a.members.some((file) => file.entryPoint)) ||
    compareText(a.name, b.name),
  );
  // Reserve cluster nodes as well as at least one file per represented module.
  // Dense branches are grouped into stable, bounded pages of actual source nodes.
  const clusterSize = 24;
  const clusterCount = (count: number) => count > clusterSize ? Math.ceil(count / clusterSize) : 0;
  let moduleLimit = Math.min(modules.length, Math.floor((MIND_MAP_LIMITS.localNodes - 1) / 2));
  while (1 + 2 * moduleLimit + clusterCount(moduleLimit) > MIND_MAP_LIMITS.localNodes) moduleLimit--;
  const visibleModules = modules.slice(0, moduleLimit);
  let remaining = MIND_MAP_LIMITS.localNodes - 1 - visibleModules.length - clusterCount(visibleModules.length);
  let offset = 0;
  let added: boolean;
  do {
    added = false;
    for (const group of visibleModules) {
      // If the next file introduces a cluster, budget for its container(s).
      const cost = 1 + clusterCount(group.selected.length + 1) - clusterCount(group.selected.length);
      if (remaining >= cost && offset === group.selected.length && offset < group.members.length) {
        group.selected.push(group.members[offset]);
        remaining -= cost;
        added = true;
      }
    }
    offset++;
  } while (remaining > 0 && added);

  let nextId = 0;
  const root: MindMapNode = {
    id: `local-${nextId++}`,
    label: clipText(model.projectName || "Project", MIND_MAP_LIMITS.labelCharacters),
    description: `${files.length} scanned files in ${modules.length} structural modules.`,
    kind: "project",
    provenance: "source",
    sources: [],
    children: [],
  };
  const moduleFacts = new Map(model.modules.map((module) => [module.name, module]));
  let mappedFileCount = 0;
  function cluster(nodes: MindMapNode[], label: string): MindMapNode[] {
    if (nodes.length <= clusterSize) return nodes;
    const result: MindMapNode[] = [];
    for (let start = 0; start < nodes.length; start += clusterSize) {
      const children = nodes.slice(start, start + clusterSize);
      result.push({
        id: "local-" + nextId++,
        label: (label === "Modules" && children.every(child => child.label.includes("/") && child.label.split("/")[0] === children[0].label.split("/")[0]) ? children[0].label.split("/")[0] + " · " : "") + label + " " + (start + 1) + "–" + (start + children.length),
        description: "Structural group for progressive exploration; expand or focus to inspect the members.",
        kind: "group", provenance: "source", sources: [], children,
        fileCount: children.reduce((sum, child) => sum + (child.fileCount ?? 1), 0),
      });
    }
    return result;
  }
  for (const group of visibleModules) {
    const module: MindMapNode = {
      id: `local-${nextId++}`,
      label: clipText(group.name, MIND_MAP_LIMITS.labelCharacters),
      description: clipText(
        moduleFacts.get(group.name)?.description?.text ??
          `${group.members.length} source file${group.members.length === 1 ? "" : "s"}.`,
        MIND_MAP_LIMITS.descriptionCharacters,
      ),
      kind: "module",
      fileCount: group.members.length,
      provenance: "source",
      sources: [],
      children: [],
    };
    for (const file of group.selected) {
      module.children.push({
        id: `local-${nextId++}`,
        label: clipText(mindMapFileDisplayName(file.path), MIND_MAP_LIMITS.labelCharacters),
        ...(file.description?.text
          ? { description: clipText(file.description.text, MIND_MAP_LIMITS.descriptionCharacters) }
          : {}),
        kind: "file",
        provenance: "source",
        sources: [{ path: file.path }],
        children: [],
      });
      mappedFileCount++;
    }
    module.children = cluster(module.children, "Files");
    root.children.push(module);
  }
  root.children = cluster(root.children, "Modules");

  const omittedFileCount = files.length - mappedFileCount;
  return {
    version: 1,
    projectName: model.projectName,
    local: { root, nodeCount: nextId, mappedFileCount, omittedFileCount },
    files: files.map((file) => ({
      path: file.path,
      displayName: clipText(mindMapFileDisplayName(file.path), MIND_MAP_LIMITS.labelCharacters),
      language: file.language,
      lineCount: file.lineCount,
      entryPoint: file.entryPoint,
      ...(file.description ? { description: { ...file.description } } : {}),
      symbols: file.symbols.map(({ name, kind, line, exported }) => ({ name, kind, line, exported })),
      uses: [...file.uses].sort(compareText),
      usedBy: [...file.usedBy].sort(compareText),
    })),
    ...(omittedFileCount > 0
      ? { notice: `The source canvas shows ${mappedFileCount} of ${files.length} files. Search and file details retain the complete source index.` }
      : {}),
  };
}

function clipText(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePriority(a: LocalDocumentationFile, b: LocalDocumentationFile): number {
  return Number(b.entryPoint) - Number(a.entryPoint) ||
    b.usedBy.length - a.usedBy.length || compareText(a.path, b.path);
}
