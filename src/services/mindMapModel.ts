import type {
  LocalDocumentationFile,
  LocalDocumentationModel,
} from "./localDocumentationModel";

/** Limits apply before rendering or accepting any provider-authored tree. */
export const MIND_MAP_LIMITS = {
  localNodes: 600,
  aiNodes: 120,
  aiDepth: 6,
  sourcesPerNode: 24,
  labelCharacters: 120,
  descriptionCharacters: 1000,
  responseCharacters: 250_000,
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
  kind: "project" | "group" | "module" | "file" | "concept";
  /** Full source module size, including files outside the bounded canvas. */
  fileCount?: number;
  provenance: "source" | "ai";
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
  ai?: MindMapTree;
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

/**
 * Accepts the provider wire shape {root: {label, description?, sources, children}}
 * or a previously validated tree. IDs, kinds, provenance and counts are always
 * recomputed; a cache can never promote an AI interpretation to a source fact.
 * Reference validation proves references exist, not that AI prose is correct.
 */
export function validateAiMindMap(raw: unknown, model: LocalDocumentationModel): MindMapTree {
  const envelope = record(raw, "mind map");
  assertKeys(envelope, ["root", "nodeCount", "mappedFileCount", "omittedFileCount"], "mind map");
  const files = new Map(model.files.map((file) => [file.path, file]));
  const visited = new WeakSet<object>();
  const mappedFiles = new Set<string>();
  let nodeCount = 0;

  function visit(value: unknown, depth: number): MindMapNode {
    if (depth > MIND_MAP_LIMITS.aiDepth) {
      throw new Error(`Mind map exceeds ${MIND_MAP_LIMITS.aiDepth} levels.`);
    }
    const node = record(value, "node");
    if (visited.has(node)) throw new Error("Mind map contains a cycle or shared node.");
    visited.add(node);
    if (++nodeCount > MIND_MAP_LIMITS.aiNodes) {
      throw new Error(`Mind map exceeds ${MIND_MAP_LIMITS.aiNodes} nodes.`);
    }
    assertKeys(node, ["label", "description", "sources", "children", "id", "kind", "provenance"], "node");
    const id = `ai-${nodeCount - 1}`;
    let label = boundedText(node.label, "label", MIND_MAP_LIMITS.labelCharacters);
    const description = node.description === undefined
      ? undefined
      : boundedText(node.description, "description", MIND_MAP_LIMITS.descriptionCharacters);
    if (!Array.isArray(node.sources) || node.sources.length > MIND_MAP_LIMITS.sourcesPerNode) {
      throw new Error(`Mind map sources must be an array of at most ${MIND_MAP_LIMITS.sourcesPerNode} references.`);
    }
    if (!Array.isArray(node.children) || node.children.length > MIND_MAP_LIMITS.aiNodes) {
      throw new Error("Mind map children must be a bounded array.");
    }
    const uniqueSources = new Map<string, MindMapSource>();
    for (const value of node.sources) {
      const reference = record(value, "source reference");
      assertKeys(reference, ["path", "symbol", "line"], "source reference");
      if (typeof reference.path !== "string" || !isSafeSourcePath(reference.path)) {
        throw new Error("Mind map contains an unsafe source path.");
      }
      const file = files.get(reference.path);
      if (!file) throw new Error("Mind map references a file outside the scanned source.");
      const source: MindMapSource = { path: file.path };
      if (reference.line !== undefined) {
        if (!Number.isSafeInteger(reference.line) || (reference.line as number) < 1 ||
            (reference.line as number) > file.lineCount) {
          throw new Error("Mind map references a line outside the source file.");
        }
        source.line = reference.line as number;
      }
      if (reference.symbol !== undefined) {
        const name = boundedText(reference.symbol, "symbol", 512);
        const matches = file.symbols.filter((symbol) => symbol.name === name);
        const lines = new Set(matches.map((symbol) => symbol.line));
        if (lines.size === 0 || (source.line !== undefined && !lines.has(source.line))) {
          throw new Error("Mind map references an unknown symbol or declaration line.");
        }
        if (source.line === undefined && lines.size > 1) {
          throw new Error("Mind map references an ambiguous symbol without its declaration line.");
        }
        source.symbol = name;
        source.line ??= matches[0].line;
      }
      mappedFiles.add(file.path);
      uniqueSources.set(JSON.stringify([source.path, source.symbol ?? "", source.line ?? 0]), source);
    }
    const children = node.children.map((child) => visit(child, depth + 1));
    if (uniqueSources.size === 0 && children.length === 0) {
      throw new Error("Every mind map leaf must cite scanned source evidence.");
    }
    // A provider may still return a generic web-page filename. Correct only
    // that label from its one exact source path; retain meaningful concepts.
    if (children.length === 0 && uniqueSources.size === 1) {
      const source = Array.from(uniqueSources.values())[0];
      const filename = source.path.split("/").pop() || source.path;
      const humanName = mindMapFileDisplayName(source.path);
      if (!source.symbol && humanName !== filename &&
          (label === source.path || label.toLowerCase() === filename.toLowerCase())) {
        label = clipText(humanName, MIND_MAP_LIMITS.labelCharacters);
      }
    }
    return {
      id,
      label,
      ...(description ? { description } : {}),
      kind: depth === 1 ? "project" : "concept",
      provenance: "ai",
      sources: Array.from(uniqueSources.values()),
      children,
    };
  }

  const root = visit(envelope.root, 1);
  if (root.children.length === 0 || mappedFiles.size === 0) {
    throw new Error("Mind map needs at least one source-backed branch.");
  }
  return {
    root,
    nodeCount,
    mappedFileCount: mappedFiles.size,
    omittedFileCount: files.size - mappedFiles.size,
  };
}

export function parseAiMindMapResponse(text: string, model: LocalDocumentationModel): MindMapTree {
  if (typeof text !== "string" || text.length > MIND_MAP_LIMITS.responseCharacters) {
    throw new Error("Mind map response is too large.");
  }
  let json = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(json);
  if (fenced) json = fenced[1].trim();
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error("Mind map response must be one complete JSON object.");
  }
  return validateAiMindMap(value, model);
}

function record(value: unknown, subject: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(`Mind map ${subject} must be a plain object.`);
  }
  if (Object.values(Object.getOwnPropertyDescriptors(value)).some((property) => property.get || property.set)) {
    throw new Error(`Mind map ${subject} cannot contain accessors.`);
  }
  return value as Record<string, unknown>;
}

function assertKeys(value: Record<string, unknown>, allowed: string[], subject: string): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error(`Mind map ${subject} contains an unsupported property.`);
  }
}

function boundedText(value: unknown, subject: string, limit: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    throw new Error(`Mind map ${subject} must be nonempty text of at most ${limit} characters.`);
  }
  return value.trim();
}

function isSafeSourcePath(value: string): boolean {
  return value.length > 0 && value.length <= 4096 &&
    !/^[a-z][a-z\d+.-]*:/i.test(value) &&
    !value.startsWith("/") && !value.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    !value.split("/").some((part) => part === ".." || part === "." || part === "");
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
