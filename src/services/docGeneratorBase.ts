import { loadIncrementalDocumentation, saveIncrementalDocumentation, writeAtomicCache } from "./incrementalDocumentationStorage";
import type { IncrementalDocumentation } from "./incrementalDocumentation";
import {resolveArchitectureSelection,readArchitectureInputs} from "./architectureInputs";
import {readCoverageInputs} from "./coverageInputs";
import { readGitHistory } from "./gitHistory";
import { buildFlowReport, type FlowReport } from "./d2Flows";
import * as vscode from "vscode";
import { getDocuMintConfiguration } from "../config/configuration";
import * as crypto from "crypto";
import { marked } from "marked";
import { WorkspaceScanner } from "../scanner/workspaceScanner";
import { BaseAIProvider } from "../providers/aiProvider";
import { ProviderFactory } from "../providers/providerFactory";
import { SourceAnalyzer } from "../analyzer/sourceAnalyzer";
import {
  DocumentationContext,
  GenerationProgress,
  DocumentationError,
  WorkspaceFile,
} from "../types";
import { SecretStorageManager } from "../config/secretStorage";
import { generateHtmlTemplate } from "./htmlTemplate";
import { DOCUMINT_OUTPUT_DIRECTORY } from "../outputDirectory";
import { GENERATION_PROMPT_SCHEMA_VERSION } from "./generationCacheIdentity";
import { buildGenerationCacheIdentity, type GenerationCacheIdentity } from "./generationCacheIdentity";
import { escapeRawHtmlOutsideMarkdownCode, escapeMarkdownPlainText } from "./markdownEscaping";
import { sanitizeRenderedMarkdownUrls } from "./htmlMarkdownSafety";
import { buildLocalDocumentationModel, type LocalDocumentationModel } from "./localDocumentationModel";
import { renderLocalFileDocumentationFromModel } from "./localFileDocumentation";
import { renderLocalProjectDocumentationFromModel } from "./localProjectDocumentation";
import {
  staticOnlyReason, buildHybridPrompt, planHybridBatches, splitHybridInput, parseHybridNotes,
  type HybridInput, type HybridBudget,
} from "./hybridLocalAi";
import { buildLocalMindMap } from "./mindMapModel";
import { buildLocalCodeMapData } from "./localCodeMapData";
import { renderLocalArchitectureDocumentationFromModel } from "./localArchitectureDocumentation";
import { readProjectInputs } from "./projectInputs";
import { renderMindMapMarkdown } from "./mindMapMarkdown";
import { normalizeMindMapMode, type MindMapMode } from "./mindMapPolicy";
import type { LocalRuntimeInfo } from "../providers/localRuntimePolicy";

export interface DocGeneratorOptions {
  provider?: string;
  model?: string;
  /** Token context window — from auto-fetch or user override in sidebar */
  contextWindow?: number;
  /** Maximum number of file documentation requests running at once. */
  concurrentRequests?: number;
  /** Minimum delay between starting provider requests, in milliseconds. */
  rateLimitDelay?: number;
  depth?: "simple" | "basic" | "standard" | "comprehensive";
  outputFormat?: "markdown" | "html" | "both";
  /** Both auto and local render the source map. */
  mindMapMode?: MindMapMode;
  scope?: "current-file" | "folder" | "workspace";
  targetFilePath?: string;
  /** Absolute fs paths to restrict generation to (single file or folder). */
  targetPaths?: string[];
}

export interface GeneratedOutputPaths {
  markdown?: string;
  html?: string;
}

interface ProjectStats {
  languages: string[];
  totalLines: number;
  fileCount: number;
}

interface PreparedFileDocumentationTask {
  index: number;
  file: WorkspaceFile;
  context: DocumentationContext;
  cacheKey: string;
  notes?: string[];
  partialNotes?: Record<string, string>;
  localFacts: string;
  staticOnly?: string;
}

interface FileDocumentationJob {
  tasks: PreparedFileDocumentationTask[];
}

const CACHE_CHECKPOINT_BATCHES = 16;

interface DocumentationCacheEntry {
  cacheKey: string;
  section?: string;
  notes?: string[];
  partialNotes?: Record<string, string>;
  generatedAt: string;
}

interface DocumentationCacheManifest {
  version: string;
  entries: Record<string, DocumentationCacheEntry>;
}

interface DocumentationAssets {
  logoHtmlSrc?: string;
}

export class DocGeneratorService {
  private static readonly CACHE_VERSION = "documint-cache-v2";
  private static readonly PROMPT_VERSION = GENERATION_PROMPT_SCHEMA_VERSION;

  private scanner: WorkspaceScanner;
  private sourceAnalyzer: SourceAnalyzer;
  private aiProvider: BaseAIProvider;
  private localRuntime?: LocalRuntimeInfo;
  private generationIdentity?: GenerationCacheIdentity;
  private semanticRequests = 0;
  private secretManager: SecretStorageManager;
  private cancellationToken?: vscode.CancellationToken;
  private progressCallback?: (progress: GenerationProgress) => void;

  constructor(
    private context: vscode.ExtensionContext,
    secretManager: SecretStorageManager,
  ) {
    this.secretManager = secretManager;
    this.scanner = new WorkspaceScanner();
    this.sourceAnalyzer = new SourceAnalyzer();
    // Default provider — overridden per-run in generateDocumentation()
    this.aiProvider = ProviderFactory.create("openai", context);
  }

  setProgressCallback(callback: (progress: GenerationProgress) => void): void {
    this.progressCallback = callback;
  }

  setCancellationToken(token: vscode.CancellationToken): void {
    this.cancellationToken = token;
  }

  async generateDocumentation(
    workspaceFolder: vscode.WorkspaceFolder,
    options: DocGeneratorOptions = {},
  ): Promise<GeneratedOutputPaths> {
    try {
      // Resolve and instantiate the correct provider for this run
      const providerName = ProviderFactory.resolveProviderName(
        options.provider,
      );
      this.aiProvider = ProviderFactory.create(providerName, this.context);
      this.localRuntime = undefined;
      this.semanticRequests = 0;
      // Resolve the documentation settings before scanning.
      const runConfiguration = getDocuMintConfiguration();
      const mindMapMode = normalizeMindMapMode(
        options.mindMapMode ?? runConfiguration.get<string>("mindMapMode"),
      );
      const model = options.model || runConfiguration.get<string>("model");
      options = { ...options, model };

      this.reportProgress({
        phase: "scanning",
        currentFile: "",
        totalFiles: 0,
        processedFiles: 0,
        percentage: 0,
        message: `Scanning workspace files (provider: ${providerName})...`,
      });

      const scannedFiles = await this.scanner.scanWorkspace(workspaceFolder, options.targetPaths);

      if (scannedFiles.length === 0) {
        throw new DocumentationError(
          "No supported files found in the selected path",
          "scan",
        );
      }
      const docsFolder = vscode.Uri.joinPath(workspaceFolder.uri, DOCUMINT_OUTPUT_DIRECTORY);
      const incremental = await loadIncrementalDocumentation(docsFolder);
      const projectAnalysis = incremental.analyze(this.sourceAnalyzer, scannedFiles, !options.targetPaths?.length);
      const files = this.sortFilesInProjectTreeOrder(scannedFiles);
      const stats = this.collectStats(files);
      this.reportProgress({
        phase: "scanning",
        currentFile: "",
        totalFiles: files.length,
        processedFiles: files.length,
        percentage: 8,
        message: `Found ${files.length} files, ${projectAnalysis.files.reduce((sum, file) => sum + file.symbols.length, 0)} symbols, and ${projectAnalysis.internalDependencies.length} internal links`,
      });

      if (this.cancellationToken?.isCancellationRequested) {
        throw new DocumentationError("Generation cancelled", "scan");
      }

      this.reportProgress({
        phase: "parsing",
        currentFile: "",
        totalFiles: files.length,
        processedFiles: 0,
        percentage: 9,
        message:
          "Preparing local CPU context: dependency graph, symbols, imports, and prompts...",
      });

      const declarations = new Set(projectAnalysis.files.filter(f => f.declarationsOnly).map(f => f.path));
      const reasons = files.map((file, id) => declarations.has(file.path)
        ? "Declarations only; no runtime behavior to explain."
        : staticOnlyReason({ id, path: file.path, language: file.language,
            source: file.content, depth: options.depth || "standard" }));
      if (reasons.some(reason => !reason) && (providerName === "ollama" || providerName === "lmstudio")) {
        this.reportProgress({
          phase: "parsing", currentFile: "", totalFiles: files.length,
          processedFiles: 0, percentage: 9,
          message: "Detecting loaded local model context and inference capabilities...",
        });
        this.localRuntime = await this.aiProvider.prepareLocalRuntime(
          model, options.contextWindow, this.cancellationToken,
        );
        if (!this.localRuntime) throw new Error("Local runtime preparation failed.");
        options = { ...options, model: this.localRuntime.model, contextWindow: this.localRuntime.contextWindow };
        this.reportProgress({
          phase: "parsing", currentFile: "", totalFiles: files.length,
          processedFiles: 0, percentage: 9,
          message: `Local runtime: ${this.localRuntime.contextWindow} context tokens, ${this.localRuntime.concurrency} parallel request(s), thinking: ${this.localRuntime.thinking ?? "runtime default"}.`,
        });
      }

      const sourceModel = buildLocalDocumentationModel(
        workspaceFolder.name, files, projectAnalysis, await readProjectInputs(workspaceFolder),
      );
      this.generationIdentity = buildGenerationCacheIdentity({
        maxTokens: runConfiguration.get<number>("maxTokens"),
        temperature: runConfiguration.get<number>("temperature") ?? 0.2,
        localMaxTokens: runConfiguration.get<number>("localMaxTokens"),
        localContextWindow: runConfiguration.get<number>("localContextWindow"),
        localThinking: runConfiguration.get<boolean>("localThinking"),
        customApiEndpoint: runConfiguration.get<string>("customApiEndpoint"),
      }, { providerName, model: options.model, depth: options.depth,
        contextWindow: reasons.some(reason => !reason)
          ? this.localRuntime?.contextWindow ?? Math.min(this.aiProvider.getMaxContextWindow(options.model), options.contextWindow || Infinity)
          : options.contextWindow });
      const fileTasks = this.prepareFileDocumentationTasks(files, options, providerName, sourceModel, reasons, incremental);

      try {
        await vscode.workspace.fs.createDirectory(docsFolder);
      } catch (error) {
        throw new DocumentationError(
          `Failed to create ${DOCUMINT_OUTPUT_DIRECTORY} folder: ${error instanceof Error ? error.message : String(error)}`,
          "write",
          undefined,
          error instanceof Error ? error : undefined,
        );
      }
      const documentationCache = await this.loadDocumentationCache(docsFolder);
      if (!options.targetPaths?.length) {
        const selected = new Set(files.map(file => file.path));
        let pruned = false;
        for (const path of Object.keys(documentationCache.entries)) {
          if (!selected.has(path)) { delete documentationCache.entries[path]; pruned = true; }
        }
        if (pruned) {
          try { await this.saveDocumentationCache(docsFolder, documentationCache); }
          catch (error) { console.warn("Could not prune documentation cache:", error); }
        }
      }
      // Persist completed CPU work before inference so a cancelled/failed AI run
      // does not force source parsing again.
      await saveIncrementalDocumentation(docsFolder, incremental);
      const documentationAssets =
        await this.ensureDocumentationAssets(docsFolder);

      const projectDocumentation = renderLocalProjectDocumentationFromModel(
        sourceModel, { provenance: "hybrid", surface: "markdown" },
      );
      this.reportProgress({
        phase: "generating", currentFile: "project summary", totalFiles: files.length,
        processedFiles: 0, percentage: 10, message: "Rendered verified project overview on CPU (no AI request).",
      });

      const totalFiles = files.length;
      const fileSections = await this.generateAiFileDocumentationSections(
        fileTasks,
        this.resolveConcurrentRequests(options, totalFiles),
        documentationCache,
        docsFolder,
      );
      const mindMap = mindMapMode === "off" ? undefined : buildLocalMindMap(sourceModel);

      if (this.localRuntime) {
        this.reportProgress({
          phase: "formatting", currentFile: "", totalFiles, processedFiles: totalFiles,
          percentage: 94, message: this.localInferenceStatus() || "Local AI semantic analysis finished.",
        });
      }
      this.throwIfCancelled("write");
      const documentBody = `\n\n---\n\n${fileSections.join("")}` +
        `\n\n---\n\n*Generated by **DocuMint** - Documentation Generator*`;
      const markdownDocumentation = projectDocumentation +
        "\n\n---\n\n" + renderLocalArchitectureDocumentationFromModel(sourceModel) +
        (mindMap ? `\n\n---\n\n${renderMindMapMarkdown(mindMap)}` : "") + documentBody;

      this.reportProgress({
        phase: "writing",
        currentFile: "documentation files",
        totalFiles,
        processedFiles: totalFiles,
        percentage: 95,
        message: "Writing documentation files...",
      });

      const outputFormat = options.outputFormat || "both";
      const outputPaths: GeneratedOutputPaths = {};

      if (outputFormat === "markdown" || outputFormat === "both") {
        const mdFile = vscode.Uri.joinPath(docsFolder, "documentation.md");
        try {
          await vscode.workspace.fs.writeFile(
            mdFile,
            Buffer.from(markdownDocumentation, "utf-8"),
          );
          outputPaths.markdown = mdFile.fsPath;
        } catch (error) {
          throw new DocumentationError(
            `Failed to write markdown: ${error instanceof Error ? error.message : String(error)}`,
            "write",
            mdFile.fsPath,
            error instanceof Error ? error : undefined,
          );
        }
      }

      if (outputFormat === "html" || outputFormat === "both") {
        const htmlFile = vscode.Uri.joinPath(docsFolder, "documentation.html");
        try {
          const coverage = await readCoverageInputs(workspaceFolder,files,{reportPaths:getDocuMintConfiguration(workspaceFolder.uri).get<string[]>("coverageReportPaths"),sourceRoots:getDocuMintConfiguration(workspaceFolder.uri).get<string[]>("coverageSourceRoots")},this.cancellationToken);
          const selection = await resolveArchitectureSelection(workspaceFolder,{base:getDocuMintConfiguration(workspaceFolder.uri).get<string>("architectureBaseRef"),head:getDocuMintConfiguration(workspaceFolder.uri).get<string>("architectureTargetRef"),targetPaths:options.targetPaths,targetLanguages:getDocuMintConfiguration(workspaceFolder.uri).get<string[]>("targetLanguages"),excludePatterns:getDocuMintConfiguration(workspaceFolder.uri).get<string[]>("excludePatterns"),coverageReportPaths:getDocuMintConfiguration(workspaceFolder.uri).get<string[]>("coverageReportPaths")},this.cancellationToken);
          const architecture = await readArchitectureInputs(workspaceFolder,selection,this.cancellationToken);
          this.throwIfCancelled("write");
          const flows = await buildFlowReport(projectAnalysis, () => !!this.cancellationToken?.isCancellationRequested, files, incremental, coverage, architecture, progress => {
            const percentage = progress.stage === "layouts"
              ? 96 + 2 * (progress.total ? progress.completed / progress.total : 1)
              : 96;
            this.reportProgress({ phase: "formatting", currentFile: "", totalFiles,
              processedFiles: totalFiles, percentage, message: progress.message });
          });
          const history = await readGitHistory(workspaceFolder, options.targetPaths?.length ? files.map(f => f.path) : undefined, this.cancellationToken);
          if (history) flows.history = history;
          this.throwIfCancelled("write");
          const htmlContent = this.convertMarkdownToHtml(
            documentBody,
            workspaceFolder.name,
            stats,
            documentationAssets.logoHtmlSrc,
            mindMap,
            sourceModel,
            flows,
          );
          await vscode.workspace.fs.writeFile(
            htmlFile,
            Buffer.from(htmlContent, "utf-8"),
          );
          outputPaths.html = htmlFile.fsPath;
        } catch (error) {
          throw new DocumentationError(
            `Failed to write HTML: ${error instanceof Error ? error.message : String(error)}`,
            "write",
            htmlFile.fsPath,
            error instanceof Error ? error : undefined,
          );
        }
      }

      await saveIncrementalDocumentation(docsFolder, incremental);
      const savedCount =
        (outputPaths.html ? 1 : 0) + (outputPaths.markdown ? 1 : 0);
      this.reportProgress({
        phase: "complete",
        currentFile: "",
        totalFiles,
        processedFiles: totalFiles,
        percentage: 100,
        message: `Documentation saved to ${DOCUMINT_OUTPUT_DIRECTORY}/ (${savedCount} file${savedCount > 1 ? "s" : ""}). ${incremental.summary()} AI semantic requests: ${this.semanticRequests}.`,
      });

      return outputPaths;
    } catch (error) {
      const docError =
        error instanceof DocumentationError
          ? error
          : new DocumentationError(
              error instanceof Error ? error.message : String(error),
              "api",
            );
      throw docError;
    }
  }

  /**
   * Collects language breakdown and line count stats from scanned files.
   */
  private collectStats(files: WorkspaceFile[]): ProjectStats {
    const langSet = new Set<string>();
    let totalLines = 0;
    for (const f of files) {
      langSet.add(this.formatLanguageLabel(f.language));
      totalLines += f.content.split("\n").length;
    }
    return {
      languages: Array.from(langSet).sort(),
      totalLines,
      fileCount: files.length,
    };
  }

  private sortFilesInProjectTreeOrder(files: WorkspaceFile[]): WorkspaceFile[] {
    return [...files].sort((a, b) =>
      this.compareProjectTreePaths(a.path, b.path),
    );
  }

  private compareProjectTreePaths(aPath: string, bPath: string): number {
    const aParts = aPath.replace(/\\/g, "/").split("/").filter(Boolean);
    const bParts = bPath.replace(/\\/g, "/").split("/").filter(Boolean);
    const maxLength = Math.max(aParts.length, bParts.length);

    for (let index = 0; index < maxLength; index++) {
      const aPart = aParts[index];
      const bPart = bParts[index];

      if (aPart === bPart) {
        continue;
      }

      if (aPart === undefined) {
        return 1;
      }
      if (bPart === undefined) {
        return -1;
      }

      const aIsFolder = index < aParts.length - 1;
      const bIsFolder = index < bParts.length - 1;
      if (aIsFolder !== bIsFolder) {
        return aIsFolder ? -1 : 1;
      }

      return aPart.localeCompare(bPart);
    }

    return 0;
  }

  private formatLanguageLabel(language: string): string {
    const normalized = language.trim().toLowerCase().replace(/[\s_-]+/g, "");
    const knownLabels: Record<string, string> = {
      csharp: "C#",
      cpp: "C++",
      css: "CSS",
      go: "Go",
      html: "HTML",
      java: "Java",
      javascript: "JavaScript",
      javascriptreact: "JavaScript React",
      json: "JSON",
      markdown: "Markdown",
      php: "PHP",
      python: "Python",
      ruby: "Ruby",
      rust: "Rust",
      scss: "SCSS",
      shellscript: "Shell Script",
      typescript: "TypeScript",
      typescriptreact: "TypeScript React",
      vue: "Vue",
      yaml: "YAML",
    };

    return (
      knownLabels[normalized] ||
      language
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[-_]+/g, " ")
        .replace(/\s+/g, " ")
        .trim() ||
      "Code"
    );
  }

  private formatLineCountLabel(count: number): string {
    return `${count.toLocaleString()} ${count === 1 ? "line" : "lines"}`;
  }

  private async generateAiFileDocumentationSections(
    tasks: PreparedFileDocumentationTask[],
    concurrentRequests: number,
    documentationCache: DocumentationCacheManifest,
    docsFolder: vscode.Uri,
  ): Promise<string[]> {
    const totalFiles = tasks.length;
    const sections = new Array<string>(totalFiles);
    const pendingTasks: PreparedFileDocumentationTask[] = [];
    let cachedFiles = 0;
    let staticFiles = 0;

    for (const task of tasks) {
      if (task.staticOnly) {
        sections[task.index] = this.renderHybridFile(task, [], task.staticOnly);
        staticFiles++;
        continue;
      }
      const cached = documentationCache.entries[task.file.path];
      if (cached?.cacheKey === task.cacheKey && Array.isArray(cached.notes) &&
          cached.notes.length && cached.notes.every(note => typeof note === "string" && note.trim())) {
        // Only the file itself was sent for inference. Refresh dependency facts
        // from this scan even when another file starts importing this one.
        sections[task.index] = this.renderHybridFile(task, cached.notes);
        cachedFiles++;
      } else if (cached && cached.cacheKey === task.cacheKey && cached.section?.trim()) {
        sections[task.index] = cached.section;
        cachedFiles++;
      } else {
        if (cached?.cacheKey === task.cacheKey && cached.partialNotes &&
            typeof cached.partialNotes === "object" && !Array.isArray(cached.partialNotes)) {
          task.partialNotes = Object.assign(Object.create(null), cached.partialNotes);
        }
        pendingTasks.push(task);
      }
    }

    if (pendingTasks.length === 0) {
      this.reportProgress({
        phase: "generating",
        currentFile: "",
        totalFiles,
        processedFiles: totalFiles,
        percentage: 90,
        message: staticFiles
          ? `Rendered ${staticFiles} source-only files on CPU and reused ${cachedFiles} cached files; no file inference needed.`
          : `Reused cached documentation for all ${totalFiles} file${totalFiles === 1 ? "" : "s"}.`,
      });
      return sections;
    }

    let nextFileIndex = 0;
    let completedFiles = cachedFiles + staticFiles;
    let generatedFiles = 0;
    let activeRequests = 0;
    const startedAt = Date.now();
    const jobs = this.createFileDocumentationJobs(pendingTasks);
    let unpersistedBatches = 0;
    let checkpointInProgress = false;

    const checkpoint = async () => {
      const batchCount = unpersistedBatches;
      unpersistedBatches = 0;
      checkpointInProgress = true;
      try {
        await this.saveDocumentationCache(docsFolder, documentationCache);
      } catch (error) {
        unpersistedBatches += batchCount;
        console.warn("Could not save the documentation cache:", error);
      } finally {
        checkpointInProgress = false;
      }
    };


    this.reportProgress({
      phase: "generating",
      currentFile: "",
      totalFiles,
      processedFiles: completedFiles,
      percentage: 12,
      message:
        `Analyzing behavior in ${pendingTasks.length}/${totalFiles} files with ${concurrentRequests} parallel provider request(s) ` +
        `(${cachedFiles} cache hits, ${staticFiles} CPU-only, ${jobs.length} request jobs)...`,
    });

    const worker = async (): Promise<void> => {
      while (true) {
        this.throwIfCancelled("api");

        const jobIndex = nextFileIndex++;
        if (jobIndex >= jobs.length) {
          return;
        }

        const job = jobs[jobIndex];
        const firstTask = job.tasks[0];
        const file = firstTask.file;
        let requestStarted = false;

        try {
          this.throwIfCancelled("api", file.path);

          requestStarted = true;
          activeRequests++;
          this.reportProgress({
            phase: "generating",
            currentFile: file.path,
            totalFiles,
            processedFiles: completedFiles,
            percentage: 12 + (completedFiles / totalFiles) * 78,
            message:
              `Documenting ${this.describeDocumentationJob(job)} ` +
              `(${activeRequests} active, ${completedFiles}/${totalFiles} done, ` +
              `ETA ${this.formatEta(startedAt, generatedFiles, pendingTasks.length)})...`,
          });

          const failedTasks = new Map<number, unknown>();
          const recorded = new Set<number>();
          let batchRecorded = false;
          const markBatch = () => {
            if (!batchRecorded) { unpersistedBatches++; batchRecorded = true; }
          };
          const recordPartial = (task: PreparedFileDocumentationTask) => {
            markBatch();
            documentationCache.entries[task.file.path] = {
              cacheKey: task.cacheKey, partialNotes: task.partialNotes,
              generatedAt: new Date().toISOString(),
            };
          };
          const recordSection = (taskIndex: number, section: string) => {
            const task = job.tasks.find(candidate => candidate.index === taskIndex);
            if (!task || recorded.has(taskIndex)) return;
            markBatch();
            recorded.add(taskIndex);
            sections[task.index] = section;
            documentationCache.entries[task.file.path] = {
              cacheKey: task.cacheKey,
              ...(task.notes ? { notes: task.notes } : { section }),
              generatedAt: new Date().toISOString(),
            };
          };
          const jobSections = await this.generateFileDocumentationJob(job, failedTasks, recordSection, recordPartial);
          for (const [taskIndex, section] of jobSections) recordSection(taskIndex, section);
          for (const task of job.tasks) {
            if (failedTasks.has(task.index)) {
              sections[task.index] = this.renderHybridFile(task, [], "AI semantic analysis unavailable; verified source facts retained. This file is eligible for retry on the next run.");
            }
          }
          if (batchRecorded && !checkpointInProgress && unpersistedBatches >= CACHE_CHECKPOINT_BATCHES) {
            await checkpoint();
          }
        } catch (error) {
          if (this.cancellationToken?.isCancellationRequested) {
            throw new DocumentationError(
              "Generation cancelled",
              "api",
              file.path,
              error instanceof Error ? error : undefined,
            );
          }

          for (const task of job.tasks) {
            if (sections[task.index] !== undefined) continue;
            console.warn(`Failed to generate docs for ${task.file.path}:`, error);
            sections[task.index] = this.renderHybridFile(task, [], "AI semantic analysis unavailable; verified source facts retained. This file is eligible for retry on the next run.");
          }
        } finally {
          if (requestStarted) {
            activeRequests--;
          }

          if (!this.cancellationToken?.isCancellationRequested) {
            completedFiles += job.tasks.length;
            generatedFiles += job.tasks.length;
            this.reportProgress({
              phase: "generating",
              currentFile: file.path,
              totalFiles,
              processedFiles: completedFiles,
              percentage: 12 + (completedFiles / totalFiles) * 78,
              message:
                `Completed ${completedFiles}/${totalFiles} files ` +
                `(${cachedFiles} cached, ${staticFiles} CPU-only, ${activeRequests} active, ETA ${this.formatEta(startedAt, generatedFiles, pendingTasks.length)})...` +
                (this.localRuntime ? " " + this.localInferenceStatus() : ""),
            });
          }
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(concurrentRequests, jobs.length) },
      () => worker(),
    );
    const results = await Promise.allSettled(workers);
    // All workers have stopped, so the last snapshot includes every completed batch.
    if (unpersistedBatches > 0) {
      await checkpoint();
    }
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (rejected) {
      throw rejected.reason;
    }

    return sections;
  }

  private prepareFileDocumentationTasks(
    files: WorkspaceFile[],
    options: DocGeneratorOptions,
    providerName: string,
    sourceModel: LocalDocumentationModel,
    reasons: (string | undefined)[],
    incremental?: IncrementalDocumentation,
  ): PreparedFileDocumentationTask[] {
    const rateLimitDelay = this.resolveRateLimitDelay(options);
    const configuredModel =
      options.model ||
      getDocuMintConfiguration()
        .get<string>("model") ||
      "";

    const localByPath = new Map(sourceModel.files.map(file => [file.path, file]));
    return files.map((file, index) => {
      const localFile = localByPath.get(file.path.replace(/\\/g, "/"));
      if (!localFile) throw new Error("Missing canonical file facts for " + file.path);
      const localFacts = "## Verified source facts\n\n" +
        (incremental ? incremental.renderFile(localFile) : renderLocalFileDocumentationFromModel(localFile)).split("\n").slice(1).join("\n").trim();

      const depth = options.depth || "standard";
      const identity = { file, providerName, model: configuredModel, depth };
      const cacheKey = this.createFileCacheKey(identity);

      return {
        index,
        file,
        cacheKey,
        localFacts,
        staticOnly: reasons[index],
        context: {
          code: file.content,
          language: file.language,
          filePath: file.path,
          depth,
          model: options.model,
          contextWindow: options.contextWindow,
          rateLimitDelay,
          cancellationToken: this.cancellationToken,
        },
      };
    });
  }

  private hybridBudget(context: DocumentationContext): HybridBudget {
    const providerWindow = this.aiProvider.getMaxContextWindow(context.model);
    return {
      contextWindow: this.localRuntime?.contextWindow ??
        Math.min(providerWindow, context.contextWindow || providerWindow),
      maxOutputTokens: this.localRuntime?.maxOutputTokens ??
        (getDocuMintConfiguration().get<number>("maxTokens") || 4000),
      // Punctuation-heavy code can significantly exceed the generic four-character
      // estimate. Leave extra input headroom in Ollama before planning chunks.
      countTokens: this.localRuntime?.transport === "ollama"
        ? text => Math.max(this.aiProvider.getTokenCount(text), Math.ceil(Buffer.byteLength(text, "utf8") / 2))
        : text => this.aiProvider.getTokenCount(text),
    };
  }

  private hybridInput(task: PreparedFileDocumentationTask): HybridInput {
    return {
      id: task.index, path: task.file.path, language: task.file.language,
      source: task.file.content, depth: task.context.depth,
    };
  }

  private createFileDocumentationJobs(tasks: PreparedFileDocumentationTask[]): FileDocumentationJob[] {
    const byIndex = new Map(tasks.map(task => [task.index, task]));
    return planHybridBatches(tasks.map(task => this.hybridInput(task)), this.hybridBudget(tasks[0].context))
      .map(batch => ({ tasks: batch.map(input => byIndex.get(input.id)!) }));
  }

  private renderHybridFile(task: PreparedFileDocumentationTask, notes: string[], notice?: string): string {
    const parts = [task.localFacts];
    if (notes.length) {
      parts.push("## AI semantic analysis\n\n> Model interpretation of supplied source; verified structural facts are listed separately.\n\n" +
        notes.map(note => note.split(/\r?\n\s*\r?\n/).map(escapeMarkdownPlainText).filter(Boolean).join("\n\n")).join("\n\n"));
    }
    if (notice) parts.push("> " + escapeMarkdownPlainText(notice));
    return this.formatFileDocumentationSection(task.file, parts.join("\n\n"));
  }

  private async requestHybridNotes(inputs: HybridInput[], context: DocumentationContext): Promise<Map<number, string>> {
    this.throwIfCancelled("api");
    this.semanticRequests++;
    const response = await this.aiProvider.generateMarkdownFromPrompt({
      ...buildHybridPrompt(inputs, this.hybridBudget(context)),
      model: context.model, rateLimitDelay: context.rateLimitDelay, cancellationToken: this.cancellationToken,
    });
    this.throwIfCancelled("api");
    return parseHybridNotes(response.documentation, inputs.map(input => input.id));
  }

  private async generateHybridSingle(task: PreparedFileDocumentationTask,
    onPartial?: (task: PreparedFileDocumentationTask) => void): Promise<string> {
    const inputs = splitHybridInput(this.hybridInput(task), this.hybridBudget(task.context));
    const notes: string[] = [];
    for (const input of inputs) {
      this.throwIfCancelled("api", task.file.path);
      // Match exactly the same file identity, split range and source slice.
      // IDs may change when a file is added or removed, but are only markers.
      const chunkKey = this.hashJson([input.startOffset, input.endOffset, input.source]);
      let text = task.partialNotes?.[chunkKey];
      if (typeof text !== "string" || !text.trim()) {
        const result = await this.requestHybridNotes([input], task.context);
        text = result.get(input.id);
        if (!text) throw new Error("Model did not return a complete semantic section.");
        if (inputs.length > 1) {
          task.partialNotes ??= Object.create(null);
          task.partialNotes![chunkKey] = text;
          onPartial?.(task);
        }
      }
      notes.push(input.startOffset === undefined ? text : "Source offsets " + input.startOffset + "–" + input.endOffset + ": " + text);
    }
    task.notes = notes;
    return this.renderHybridFile(task, notes);
  }

  private async generateFileDocumentationJob(
    { tasks }: FileDocumentationJob, failedTasks: Map<number, unknown>,
    onComplete?: (taskIndex: number, section: string) => void,
    onPartial?: (task: PreparedFileDocumentationTask) => void,
  ): Promise<Map<number, string>> {
    if (tasks.length === 1) {
      const section = await this.generateHybridSingle(tasks[0], onPartial);
      onComplete?.(tasks[0].index, section);
      return new Map([[tasks[0].index, section]]);
    }
    // Preserve every valid sibling before retrying missing sections. A failed
    // or cancelled retry must not discard already completed provider work.
    const notes = await this.requestHybridNotes(tasks.map(task => this.hybridInput(task)), tasks[0].context);
    const sections = new Map<number, string>();
    const complete = (task: PreparedFileDocumentationTask, section: string) => {
      sections.set(task.index, section);
      onComplete?.(task.index, section);
    };
    for (const task of tasks) {
      const text = notes.get(task.index);
      if (text) {
        task.notes = [text];
        complete(task, this.renderHybridFile(task, [text]));
      }
    }
    for (const task of tasks) {
      if (sections.has(task.index)) continue;
      this.throwIfCancelled("api", task.file.path);
      try {
        complete(task, await this.generateHybridSingle(task, onPartial));
      } catch (error) {
        this.throwIfCancelled("api", task.file.path);
        failedTasks.set(task.index, error);
      }
    }
    return sections;
  }

  private localInferenceStatus(): string {
    const m = this.aiProvider.getLocalInferenceMetrics();
    if (!m) return "";
    return `Local inference: ${m.requests} requests, ${m.failed} failed, ${m.inputTokens} reported input tokens, ${m.outputTokens} reported output tokens (${m.reportedRequests}/${m.requests} requests report usage), ${(m.elapsedMs / 1000).toFixed(1)}s summed request time` +
      (m.decodeMs > 0 ? `, ${(m.decodeTokens * 1000 / m.decodeMs).toFixed(1)} output tokens/s (Ollama decode)` : "") + ".";
  }

  private describeDocumentationJob(job: FileDocumentationJob): string {
    if (job.tasks.length === 1) {
      return job.tasks[0].file.path;
    }
    return `${job.tasks.length} small files starting at ${job.tasks[0].file.path}`;
  }

  private formatFileDocumentationSection(
    file: WorkspaceFile,
    documentation: string,
  ): string {
    const lineCount = file.content.split("\n").length;
    const renderedFileMeta = `${this.createFileMetaMarker(file, lineCount)}\n\n`;
    return `# ${file.path}\n\n${renderedFileMeta}${documentation.trim()}\n\n---\n\n`;
  }

  private createFileMetaMarker(file: WorkspaceFile, lineCount: number): string {
    const payload = Buffer.from(
      JSON.stringify({
        language: this.formatLanguageLabel(file.language),
        lines: this.formatLineCountLabel(lineCount),
        path: file.path,
      }),
      "utf-8",
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");

    return `[[DOCUMINT_FILE_META:${payload}]]`;
  }

  private resolveConcurrentRequests(
    options: DocGeneratorOptions,
    totalFiles: number,
  ): number {
    if (this.localRuntime) return Math.min(totalFiles, this.localRuntime.concurrency);
    const configuration = getDocuMintConfiguration();
    const configured =
      options.concurrentRequests ??
      configuration.get<number>("concurrentRequests") ??
      5;
    const parsed = Number(configured);
    const bounded = Number.isFinite(parsed) ? Math.floor(parsed) : 5;
    return Math.min(Math.max(bounded, 1), Math.min(totalFiles, 15));
  }

  private resolveRateLimitDelay(options: DocGeneratorOptions): number {
    if (this.aiProvider.isLocal) {
      return 0;
    }

    const configuration = getDocuMintConfiguration();
    const configured =
      options.rateLimitDelay ??
      configuration.get<number>("rateLimitDelay") ??
      0;
    const parsed = Number(configured);
    return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
  }

  private async loadDocumentationCache(
    docsFolder: vscode.Uri,
  ): Promise<DocumentationCacheManifest> {
    const empty: DocumentationCacheManifest = {
      version: DocGeneratorService.CACHE_VERSION,
      entries: Object.create(null),
    };
    const cacheFile = vscode.Uri.joinPath(docsFolder, ".documint-cache.json");

    try {
      const bytes = await vscode.workspace.fs.readFile(cacheFile);
      const parsed = JSON.parse(Buffer.from(bytes).toString("utf-8")) as
        | DocumentationCacheManifest
        | undefined;
      if (
        !parsed ||
        parsed.version !== DocGeneratorService.CACHE_VERSION ||
        !parsed.entries || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)
      ) {
        return empty;
      }
      return { ...parsed, entries: Object.assign(Object.create(null), parsed.entries) };
    } catch {
      return empty;
    }
  }

  private async saveDocumentationCache(
    docsFolder: vscode.Uri,
    cache: DocumentationCacheManifest,
  ): Promise<void> {
    await writeAtomicCache(docsFolder, ".documint-cache.json", JSON.stringify(cache, null, 2));
  }

  private async ensureDocumentationAssets(
    docsFolder: vscode.Uri,
  ): Promise<DocumentationAssets> {
    const sourceLogo = vscode.Uri.joinPath(
      this.context.extensionUri,
      "resources",
      "icon.png",
    );
    try {
      const logoBytes = await vscode.workspace.fs.readFile(sourceLogo);
      const base64Logo = Buffer.from(logoBytes).toString("base64");
      return {
        logoHtmlSrc: `data:image/png;base64,${base64Logo}`,
      };
    } catch (error) {
      console.warn("[Documint] Failed to copy documentation logo:", error);
      return {};
    }
  }

  private createFileCacheKey(input: {
    file: WorkspaceFile;
    providerName: string;
    model: string;
    depth: "simple" | "basic" | "standard" | "comprehensive";
  }): string {
    return this.hashJson({
      promptVersion: DocGeneratorService.PROMPT_VERSION,
      generationIdentity: this.generationIdentity,
      localRuntime: this.localRuntime?.fingerprint,
      localHybridPolicy: this.localRuntime ? "hybrid-v2" : undefined,
      providerName: input.providerName,
      model: input.model,
      depth: input.depth,
      filePath: input.file.path,
      language: input.file.language,
      contentHash: this.hashText(input.file.content),

    });
  }

  private hashJson(value: unknown): string {
    return this.hashText(JSON.stringify(value));
  }

  private hashText(value: string): string {
    return crypto.createHash("sha256").update(value).digest("hex");
  }

  private formatEta(
    startedAt: number,
    completedGenerated: number,
    totalToGenerate: number,
  ): string {
    if (completedGenerated <= 0) {
      return "calculating";
    }

    const elapsedMs = Date.now() - startedAt;
    const remaining = Math.max(totalToGenerate - completedGenerated, 0);
    const etaMs = (elapsedMs / completedGenerated) * remaining;
    if (!Number.isFinite(etaMs) || etaMs <= 0) {
      return "less than 1m";
    }

    const totalSeconds = Math.ceil(etaMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes <= 0) {
      return `${seconds}s`;
    }
    if (minutes < 60) {
      return `${minutes}m ${seconds}s`;
    }

    const hours = Math.floor(minutes / 60);
    const remainderMinutes = minutes % 60;
    return `${hours}h ${remainderMinutes}m`;
  }

  private throwIfCancelled(
    type: "scan" | "parse" | "chunk" | "api" | "format" | "write",
    filePath?: string,
  ): void {
    if (this.cancellationToken?.isCancellationRequested) {
      throw new DocumentationError("Generation cancelled", type, filePath);
    }
  }

  private reportProgress(progress: GenerationProgress): void {
    if (this.progressCallback) {
      this.progressCallback(progress);
    }
  }

  private sanitizeId(text: string): string {
    return text
      .toLowerCase()
      .replace(/[/\\]/g, "-") // path separators → dash (preserves folder/file structure)
      .replace(/\./g, "-") // dots → dash  (preserves .jsx, .tsx etc.)
      .replace(/[^\w-]/g, "") // remove everything else that isn't word char or dash
      .replace(/-+/g, "-") // collapse multiple dashes
      .replace(/^-|-$/g, "") // trim leading / trailing dashes
      .substring(0, 100);
  }

  /** Strip inline markdown syntax so TOC text matches rendered heading text. */
  private stripInlineMarkdown(text: string): string {
    return text
      .replace(/`([^`]+)`/g, "$1") // `code` → code
      .replace(/\*\*([^*]+)\*\*/g, "$1") // **bold** → bold
      .replace(/\*([^*]+)\*/g, "$1") // *italic* → italic
      .replace(/__([^_]+)__/g, "$1") // __bold__ → bold
      .replace(/_([^_]+)_/g, "$1") // _italic_ → italic
      .trim();
  }

  private convertMarkdownToHtml(
    markdown: string,
    projectName: string,
    stats: ProjectStats,
    logoHtmlSrc: string | undefined,
    mindMap: ReturnType<typeof buildLocalMindMap> | undefined,
    sourceModel: LocalDocumentationModel,
    flows?: FlowReport,
  ): string {
    marked.setOptions({ gfm: true, breaks: true });

    const markdownWithoutRawHtml =
      escapeRawHtmlOutsideMarkdownCode(markdown);

    // Normalise Windows backslash paths in headings before parsing
    const normalisedMarkdown = markdownWithoutRawHtml.replace(
      /^(#{1,4}\s+.+)$/gm,
      (line) => line.replace(/\\/g, "/"),
    );

    // ── Single-pass: parse markdown → HTML, assign IDs, collect TOC entries ──
    // Building both the HTML and the TOC from the SAME rendered source guarantees
    // TOC text always matches the visible heading text exactly.
    const seenIds = new Map<string, number>();
    const makeUniqueId = (base: string): string => {
      const n = seenIds.get(base) ?? 0;
      seenIds.set(base, n + 1);
      return n === 0 ? base : `${base}-${n}`;
    };

    interface HeadingEntry {
      level: number;
      text: string;
      id: string;
      filePath?: string;
    }
    const allHeadings: HeadingEntry[] = [];
    let currentH2Id = "";

    // Parse markdown to HTML first
    let htmlContent = sanitizeRenderedMarkdownUrls(
      marked.parse(normalisedMarkdown) as string,
    );
    htmlContent = this.renderFileMetaMarkers(htmlContent);
    const knownFiles = new Map(
      sourceModel.files.map((file) => [this.escapeHtml(file.path), file.path]),
    );
    // Generated metadata preserves the exact path even when Markdown treats
    // punctuation in the file heading as formatting. Only scanned paths may
    // become navigation targets; provider-authored headings alone are not enough.
    htmlContent = htmlContent.replace(
      /(<h1)([^>]*>(?:(?!<\/h1>)[\s\S])*<\/h1>)(\s*<div class="file-meta-line"[^>]*>(?:(?!<\/div>)[\s\S])*<\/div>)/gi,
      (full, start: string, heading: string, metadata: string) => {
        const title = /class="file-meta-chip file-meta-path" title="([^"]*)"/.exec(metadata)?.[1];
        const filePath = title ? knownFiles.get(title) : undefined;
        return filePath
          ? `${start} data-documint-file-path="${this.escapeHtml(filePath)}"${heading}${metadata}`
          : full;
      },
    );

    // Replace every h1–h6 tag: strip inner tags to get plain text, build unique
    // ID, push to allHeadings list, return tag with injected id attribute.
    htmlContent = htmlContent.replace(
      /<(h[1-6])([^>]*)>([\s\S]+?)<\/\1>/gi,
      (_full, tag, attrs, innerHtml) => {
        const level = parseInt(tag[1], 10);
        // Plain text used for ID generation (no HTML tags, no markdown syntax)
        const encodedPath = /(?:^|\s)data-documint-file-path="([^"]*)"/.exec(attrs)?.[1];
        const filePath = encodedPath ? knownFiles.get(encodedPath) : undefined;
        const plainText = filePath ?? this.stripInlineMarkdown(
          innerHtml.replace(/<[^>]+>/g, ""),
        ).trim();
        let base = this.sanitizeId(plainText);
        // Scope sub-section IDs under their parent file-section to prevent
        // cross-file collisions (every file has its own "Overview", "API Reference" etc.)
        if (level >= 2 && currentH2Id) {
          base = `${currentH2Id}--${base}`;
        }
        const id = makeUniqueId(base);
        if (level === 1) currentH2Id = id;
        allHeadings.push({ level, text: plainText, id, filePath });
        return `<${tag} id="${id}"${attrs}>${innerHtml}</${tag}>`;
      },
    );

    // ── Build multi-level TOC ─────────────────────────────────────────────────
    // H1 = file path (bold, top-level), H2–H6 = sub-sections indented under it
    let tocHtml = "<ul>";
    let firstH1 = true;
    // Skip the very first h1 (project title) — it's in the topbar already
    let projectTitleSkipped = false;
    for (const h of allHeadings.filter((h) => h.level >= 1 && h.level <= 6)) {
      if (h.level === 1 && !projectTitleSkipped) {
        projectTitleSkipped = true;
        if (!h.filePath) continue;
      }
      if (h.level === 1) {
        if (!firstH1) {
          tocHtml += `<li style="height:6px;"></li>`;
        }
        firstH1 = false;
      }
      const cls = `toc-link level-${h.level}`;
      const inner =
        h.level === 1
          ? `<span class="toc-text">${this.escapeHtml(h.text)}</span>`
          : `<span class="toc-text">${this.escapeHtml(h.text)}</span>`;
      const fileAttribute = h.filePath
        ? ` data-documint-file-path="${this.escapeHtml(h.filePath)}"`
        : "";
      tocHtml += `<li><a href="#${h.id}" class="${cls}"${fileAttribute}>${inner}</a></li>`;
    }
    tocHtml += "</ul>";

    return generateHtmlTemplate({
      title: `${projectName} — Documentation`,
      tocHtml,
      contentHtml: htmlContent,
      projectName,
      fileCount: stats.fileCount,
      generationDate: new Date().toLocaleString(),
      languages: stats.languages,
      totalLines: stats.totalLines,
      logoSrc: logoHtmlSrc,
      mindMap,
      flows,
      localCodeMap: buildLocalCodeMapData(sourceModel),
      externalAssets: false,
    });
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  private renderFileMetaMarkers(htmlContent: string): string {
    return htmlContent
      .replace(
        /<p>\s*\[\[DOCUMINT_FILE_META:([A-Za-z0-9_-]+)\]\]\s*<\/p>/g,
        (_match, payload: string) => this.renderFileMetaHtml(payload),
      )
      .replace(
        /\[\[DOCUMINT_FILE_META:([A-Za-z0-9_-]+)\]\]/g,
        (_match, payload: string) => this.renderFileMetaHtml(payload),
      );
  }

  private renderFileMetaHtml(payload: string): string {
    try {
      const decodedPayload = payload.replace(/-/g, "+").replace(/_/g, "/");
      const paddedPayload = decodedPayload.padEnd(
        decodedPayload.length + ((4 - (decodedPayload.length % 4)) % 4),
        "=",
      );
      const parsed = JSON.parse(
        Buffer.from(paddedPayload, "base64").toString("utf-8"),
      ) as { language?: unknown; lines?: unknown; path?: unknown };

      const language =
        typeof parsed.language === "string" ? parsed.language : "Code";
      const lines = typeof parsed.lines === "string" ? parsed.lines : "0 lines";
      const path = typeof parsed.path === "string" ? parsed.path : "";

      return [
        '<div class="file-meta-line" aria-label="File metadata">',
        `<span class="file-meta-chip file-meta-language">${this.escapeHtml(language)}</span>`,
        `<span class="file-meta-chip file-meta-lines">${this.escapeHtml(lines)}</span>`,
        `<span class="file-meta-chip file-meta-path" title="${this.escapeHtml(path)}">${this.escapeHtml(path)}</span>`,
        "</div>",
      ].join("");
    } catch {
      return "";
    }
  }

}
