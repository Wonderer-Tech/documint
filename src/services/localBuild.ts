import { SourceAnalyzer } from "../analyzer/sourceAnalyzer";
import type { WorkspaceFile } from "../types";
import { IncrementalDocumentation } from "./incrementalDocumentation";
import { buildFlowReport } from "./d2Flows";
import { buildLocalDocumentationDocument } from "./localDocumentationDocument";
import type { readGitHistory } from "./gitHistory";
import type { readProjectInputs } from "./projectInputs";
import type { readArchitectureInputs } from "./architectureInputs";
import type { readCoverageInputs } from "./coverageInputs";

export interface LocalJob {
  name: string;
  files: WorkspaceFile[];
  full: boolean;
  format: "html" | "markdown" | "both";
  cache?: string;
  mindMap: boolean;
  inputs: Awaited<ReturnType<typeof readProjectInputs>>;
  history: Awaited<ReturnType<typeof readGitHistory>>;
  architecture?: Awaited<ReturnType<typeof readArchitectureInputs>>;
  coverage: Awaited<ReturnType<typeof readCoverageInputs>>;
}

export async function buildLocal(job: LocalJob, progress: (message: string, percentage: number) => void) {
  const incremental = IncrementalDocumentation.deserialize(job.cache);
  const project = incremental.analyze(new SourceAnalyzer(), job.files, job.full);
  progress("Building local project, API, and dependency documentation...", 65);
  const flows = job.format === "markdown" ? undefined :
    await buildFlowReport(project, () => false, job.files, incremental, job.coverage, job.architecture,
      event => progress(event.message, event.stage === "layouts"
        ? 70 + 10 * (event.total ? event.completed / event.total : 1) : 68), undefined, 4);
  if (flows && job.history) flows.history = job.history;
  progress("Rendering documentation and interactive visuals...", 81);
  const document = buildLocalDocumentationDocument(job.name, job.files, project,
    { ...job.inputs, mindMap: job.mindMap, flows, renderFile: file => incremental.renderFile(file) });
  let cache: string | undefined;
  if (incremental.dirty) {
    try { cache = incremental.serialize(); }
    catch { /* Cache failure must not discard generated output. */ }
  }
  return { cache, partial: !!flows?.partial, summary: incremental.summary(),
    html: job.format === "markdown" ? "" : document.html,
    markdown: job.format === "html" ? "" : document.markdown };
}

export type LocalResult = Awaited<ReturnType<typeof buildLocal>>;
export type LocalMessage = {message: string; percentage: number} | {result: LocalResult} | {error: string};
