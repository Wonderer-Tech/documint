import type { ErFacts } from "../analyzer/erEvidence";
import type { ApiOperation } from "./apiExplorer";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import type { WorkspaceFile } from "../types";
import type { FileAnalysis, ProjectAnalysis, SourceAnalyzer } from "../analyzer/sourceAnalyzer";
import type { LanguageAnalysis } from "../analyzer/languageFlows";
import type { LocalDocumentationFile } from "./localDocumentationModel";
import { renderLocalFileDocumentationFromModel } from "./localFileDocumentation";

// Increment when persisted parser, rendering or layout semantics change.
export const INCREMENTAL_DOCUMENTATION_VERSION = "incremental-v18";
export const INCREMENTAL_DOCUMENTATION_CACHE_FILE = ".documint-incremental-cache.json";
const MAX_BYTES = 32 * 1024 * 1024;
// Keep enough reusable geometry for medium-sized real projects without
// allowing unbounded decompression or a cache larger than the disk budget.
const MAX_LAYOUTS = 8192;
const MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const COMPRESS_ABOVE = 1024 * 1024;
type Point = { x: number; y: number };
export interface CachedLayout { positions: Point[]; routes: Point[][] }
interface FileRecord {
  key: string;
  analysis: FileAnalysis;
  languageAnalysis?: LanguageAnalysis;
  apiContracts?: ApiOperation[];
  databaseFacts?: ErFacts;
  section?: { key: string; markdown: string };
}
interface Payload {
  files: [string, FileRecord][];
  layouts: [string, CachedLayout][];
}
const digest = (content: string) => createHash("sha256").update(content).digest("hex");
const hash = (value: unknown) => digest(JSON.stringify(value));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sourceKey = (file: WorkspaceFile) => hash([file.path, file.language, digest(file.content)]);

// A cached analysis is intentionally *unresolved*. Every run links imports,
// call/data graphs and entry points against the current scanned selection.
export class IncrementalDocumentation {
  private files = new Map<string, FileRecord>();
  private layouts = new Map<string, CachedLayout>();
  dirty = false;
  readonly stats = { parsed: 0, reused: 0, rendered: 0, sectionsReused: 0, flowsParsed: 0, flowsReused: 0, layoutsCompiled: 0, layoutsReused: 0 };

  static deserialize(serialized?: string): IncrementalDocumentation {
    const cache = new IncrementalDocumentation();
    if (!serialized || Buffer.byteLength(serialized) > MAX_BYTES) return cache;
    try {
      const envelope = JSON.parse(serialized);
      if (envelope.version !== INCREMENTAL_DOCUMENTATION_VERSION ||
          typeof envelope.payload !== "string" || digest(envelope.payload) !== envelope.checksum) return cache;
      if (envelope.encoding !== undefined && envelope.encoding !== "gzip-base64") return cache;
      const decoded = envelope.encoding === "gzip-base64"
        ? gunzipSync(Buffer.from(envelope.payload, "base64"), { maxOutputLength: MAX_UNCOMPRESSED_BYTES }).toString("utf8")
        : envelope.payload;
      const payload = JSON.parse(decoded) as Payload;
      const files = new Map(payload.files);
      const layouts = new Map(payload.layouts);
      for (const [path, item] of files) {
        if (typeof path !== "string" || typeof item?.key !== "string" || item.analysis?.path !== path ||
            typeof item.analysis.language !== "string" || !Array.isArray(item.analysis.imports) ||
            !Array.isArray(item.analysis.symbols) || !Array.isArray(item.analysis.todos)) return cache;
      }
      cache.files = files;
      cache.layouts = layouts;
    } catch { /* malformed or obsolete cache is a cold run */ }
    return cache;
  }

  serialize(): string | undefined {
    const raw = JSON.stringify({ files: [...this.files], layouts: [...this.layouts] });
    const bytes = Buffer.byteLength(raw);
    if (bytes > MAX_UNCOMPRESSED_BYTES) return undefined;
    const encoding = bytes > COMPRESS_ABOVE ? "gzip-base64" : undefined;
    const payload = encoding ? gzipSync(raw, { level: 1 }).toString("base64") : raw;
    const serialized = JSON.stringify({ version: INCREMENTAL_DOCUMENTATION_VERSION, checksum: digest(payload), payload, encoding });
    return Buffer.byteLength(serialized) <= MAX_BYTES ? serialized : undefined;
  }

  analyze(analyzer: SourceAnalyzer, files: WorkspaceFile[], fullSelection: boolean): ProjectAnalysis {
    if (fullSelection) {
      const selected = new Set(files.map(file => file.path));
      for (const path of this.files.keys()) {
        if (!selected.has(path)) { this.files.delete(path); this.dirty = true; }
      }
    }
    const parse = (file: WorkspaceFile) => {
      const key = sourceKey(file);
      const existing = this.files.get(file.path);
      if (existing?.key === key && existing.analysis.language === file.language) {
        this.stats.reused++;
        return clone(existing.analysis);
      }
      const analysis = analyzer.analyzeFile(file);
      this.files.set(file.path, { key, analysis: clone(analysis) });
      this.stats.parsed++;
      this.dirty = true;
      return analysis;
    };
    try {
      return analyzer.analyzeProject(files, parse);
    } catch (error) {
      // A damaged cached fact must never prevent a normal cold generation.
      if (!this.stats.reused) throw error;
      this.files.clear();
      this.stats.parsed = this.stats.reused = 0;
      this.dirty = true;
      return analyzer.analyzeProject(files, parse);
    }
  }

  renderFile(file: LocalDocumentationFile): string {
    // Includes fresh resolved imports, reverse dependents, entry-point flags,
    // symbols and line counts; not merely the hash of the file's source.
    const record = this.files.get(file.path);
    const key = hash(file);
    if (record?.section?.key === key && typeof record.section.markdown === "string") {
      this.stats.sectionsReused++;
      return record.section.markdown;
    }
    const markdown = renderLocalFileDocumentationFromModel(file);
    this.stats.rendered++;
    if (record) { record.section = { key, markdown }; this.dirty = true; }
    return markdown;
  }

  async languageFlows(file: WorkspaceFile, parse: () => Promise<LanguageAnalysis>): Promise<LanguageAnalysis> {
    const record = this.files.get(file.path);
    if (record?.key === sourceKey(file) && Array.isArray(record.languageAnalysis?.flows) && record.languageAnalysis?.complexity && record.languageAnalysis?.deadCode && record.languageAnalysis?.securityFacts && record.languageAnalysis?.searchFacts) {
      this.stats.flowsReused++;
      return clone(record.languageAnalysis!);
    }
    const result = await parse(); // failures are deliberately not cached
    this.stats.flowsParsed++;
    if (record?.key === sourceKey(file)) { record.languageAnalysis = clone(result); this.dirty = true; }
    return result;
  }

  async apiContracts(file: WorkspaceFile, parse: () => Promise<ApiOperation[]>): Promise<ApiOperation[]> {
    const record = this.files.get(file.path);
    if (record?.key === sourceKey(file) && Array.isArray(record.apiContracts)) return clone(record.apiContracts);
    const operations = await parse();
    if (record?.key === sourceKey(file)) { record.apiContracts = clone(operations); this.dirty = true; }
    return operations;
  }

  databaseFacts(file: WorkspaceFile, parse: () => ErFacts): ErFacts {
    const record = this.files.get(file.path);
    if (record?.key === sourceKey(file) && record.databaseFacts && Array.isArray(record.databaseFacts.entities) &&
        Array.isArray(record.databaseFacts.alters) && Array.isArray(record.databaseFacts.limitations)) return clone(record.databaseFacts);
    const facts = parse();
    if (record?.key === sourceKey(file)) { record.databaseFacts = clone(facts); this.dirty = true; }
    return facts;
  }

  getLayout(topology: string, nodeCount: number, edgeCount: number): CachedLayout | undefined {
    const layout = this.layouts.get(digest(topology));
    const point = (p: Point) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
    if (layout && Array.isArray(layout.positions) && layout.positions.length === nodeCount &&
        layout.positions.every(point) && Array.isArray(layout.routes) && layout.routes.length === edgeCount &&
        layout.routes.every(route => Array.isArray(route) && route.length >= 2 && route.every(point))) {
      this.stats.layoutsReused++;
      return clone(layout);
    }
    return undefined;
  }

  setLayout(topology: string, layout: CachedLayout): void {
    const key = digest(topology);
    this.layouts.delete(key);
    this.layouts.set(key, clone(layout));
    while (this.layouts.size > MAX_LAYOUTS) this.layouts.delete(this.layouts.keys().next().value!);
    this.stats.layoutsCompiled++;
    this.dirty = true;
  }

  summary(): string {
    const s = this.stats;
    return `Incremental: ${s.parsed} source files parsed, ${s.reused} reused; ${s.rendered} file sections rendered, ${s.sectionsReused} reused; ${s.flowsParsed} language flows parsed, ${s.flowsReused} reused; ${s.layoutsCompiled} D2 layouts compiled, ${s.layoutsReused} reused.`;
  }
}
