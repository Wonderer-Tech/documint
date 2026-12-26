import { resolveDataGraph } from "./jsDataFlow";
import { resolveCallGraph } from "./jsCallGraph";
import * as path from "path";
import type { WorkspaceFile } from "../types";
import {
  SourceAnalyzer as BaseSourceAnalyzer,
  type FileAnalysis,
  type ProjectAnalysis,
} from "./sourceAnalyzerBase";
import {
  analyzeJavaScriptLikeFile,
  isJavaScriptLikeWorkspaceFile,
} from "./typescriptSourceAnalyzer";

export type {
  FileAnalysis,
  FileDependencyIndex,
  ProjectAnalysis,
  SourceDescription,
  SourceImport,
  SourceSymbol,
  SourceSymbolKind,
  SourceSymbolScope,
  TodoComment,
} from "./sourceAnalyzerBase";

const MODERN_MODULE_EXTENSIONS = ["mts", "cts", "mjs", "cjs"] as const;
const JAVASCRIPT_LIKE_LANGUAGES = new Set([
  "typescript",
  "typescriptreact",
  "javascript",
  "javascriptreact",
]);

/**
 * Public analyzer facade.
 *
 * JS/TS-family files are analyzed with Babel's JavaScript/TypeScript AST so
 * multiline imports/declarations, modifiers, declaration scope, and class
 * methods are represented structurally. Other languages keep the existing
 * cross-language analyzer. The facade also resolves modern Node/TypeScript
 * module extensions such as .mts/.cts/.mjs/.cjs.
 */
export class SourceAnalyzer extends BaseSourceAnalyzer {
  analyzeFile(file: WorkspaceFile): FileAnalysis {
    if (!isJavaScriptLikeWorkspaceFile(file)) {
      return super.analyzeFile(file);
    }

    return analyzeJavaScriptLikeFile(file);
  }

  analyzeProject(files: WorkspaceFile[], analyzeFile?: (file: WorkspaceFile) => FileAnalysis): ProjectAnalysis {
    const project = super.analyzeProject(files, analyzeFile);
    const pathIndex = new Set(project.files.map((file) => normalize(file.path)));
    const existingEdges = new Set(
      project.internalDependencies.map((edge) =>
        dependencyKey(edge.from, edge.to, edge.source),
      ),
    );

    for (const file of project.files) {
      if (!JAVASCRIPT_LIKE_LANGUAGES.has(file.language)) {
        continue;
      }

      const fromPath = normalize(file.path);
      const baseDir = path.posix.dirname(fromPath);

      for (const sourceImport of file.imports) {
        if (sourceImport.resolvedPath || !sourceImport.source.startsWith(".")) {
          continue;
        }

        const basePath = normalize(path.posix.join(baseDir, sourceImport.source));
        const candidates = [
          ...MODERN_MODULE_EXTENSIONS.map((extension) =>
            `${basePath}.${extension}`,
          ),
          ...MODERN_MODULE_EXTENSIONS.map((extension) =>
            `${basePath}/index.${extension}`,
          ),
        ];
        const resolvedPath = candidates.find((candidate) =>
          pathIndex.has(candidate),
        );
        if (!resolvedPath) {
          continue;
        }

        sourceImport.resolvedPath = resolvedPath;
        const key = dependencyKey(file.path, resolvedPath, sourceImport.source);
        if (!existingEdges.has(key)) {
          project.internalDependencies.push({
            from: file.path,
            to: resolvedPath,
            source: sourceImport.source,
          });
          existingEdges.add(key);
        }
      }
    }

    project.callGraph = resolveCallGraph(project);
    project.dataGraph = resolveDataGraph(project.files.flatMap(f => f.callFacts?.data ? [f.callFacts.data] : []), project.callGraph, project.files.map(f => f.path));
    return project;
  }
}

function dependencyKey(from: string, to: string, source: string): string {
  return `${normalize(from)}\u0000${normalize(to)}\u0000${source}`;
}

function normalize(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}
