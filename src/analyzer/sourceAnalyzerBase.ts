import * as path from "path";
import type { WorkspaceFile } from "../types";

export type SourceSymbolKind =
  | "class"
  | "function"
  | "method"
  | "interface"
  | "type"
  | "enum"
  | "constant"
  | "variable"
  | "export"
  | "struct"
  | "trait";

export type SourceSymbolScope = "module" | "class" | "function" | "unknown";

export interface SourceDescription {
  text: string;
  source:
    | "file-comment"
    | "declaration-comment"
    | "module-docstring"
    | "package-comment";
  line?: number;
}

export interface SourceSymbol {
  name: string;
  kind: SourceSymbolKind;
  line: number;
  exported: boolean;
  signature: string;
  scope?: SourceSymbolScope;
  description?: SourceDescription;
}

export interface SourceImport {
  source: string;
  line: number;
  symbols: string[];
  resolvedPath?: string;
}

export interface TodoComment {
  line: number;
  text: string;
}

export interface FileAnalysis {
  callFacts?: import("./jsCallGraph").CallFacts;
  flows?: import("./sourceFlows").Flow[];
  securityFacts?: import("./securityFacts").SecurityFacts;
  dependencyFacts?: import("./dependencyFacts").DependencyFacts;
  deadCode?: import("./deadCode").DeadFacts;
  complexity?: import("./complexity").ComplexityFacts;
  searchFacts?: import("./codeSearchFacts").CodeSearchFacts;
  declarationsOnly?: boolean;
  path: string;
  language: string;
  imports: SourceImport[];
  symbols: SourceSymbol[];
  todos: TodoComment[];
  description?: SourceDescription;
  referencedEnvironmentVariables?: string[];
}

export interface ProjectAnalysis {
  aliases?: Record<string,string>;
  dataGraph?: import("./jsDataFlow").DataGraph;
  callGraph?: import("./jsCallGraph").CallGraph;
  files: FileAnalysis[];
  entryPoints: string[];
  externalDependencies: string[];
  internalDependencies: Array<{
    from: string;
    to: string;
    source: string;
  }>;
}

export interface FileDependencyIndex {
  dependenciesByPath: Map<string, ProjectAnalysis["internalDependencies"]>;
  dependentsByPath: Map<string, ProjectAnalysis["internalDependencies"]>;
}

const JAVASCRIPT_CONTROL_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "with",
]);

const TYPED_LANGUAGE_NON_METHOD_PREFIXES = new Set([
  "return",
  "throw",
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "case",
  "else",
  "do",
  "new",
  "delete",
]);

const INTERNAL_IMPORT_EXTENSIONS = [
  "ts",
  "tsx",
  "js",
  "jsx",
  "py",
  "go",
  "rs",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hh",
  "hpp",
  "hxx",
  "cs",
  "java",
  "kt",
  "php",
  "rb",
  "swift",
  "scala",
  "sh",
  "yaml",
  "yml",
  "json",
  "xml",
  "html",
  "css",
  "scss",
  "sql",
];

interface PythonImportBuffer {
  line: number;
  text: string;
}

export class SourceAnalyzer {
  analyzeProject(files: WorkspaceFile[], analyzeFile = (file: WorkspaceFile) => this.analyzeFile(file)): ProjectAnalysis {
    const analyses = files.map(analyzeFile);
    const pathIndex = new Set(analyses.map((file) => this.normalize(file.path)));
    const internalDependencies: ProjectAnalysis["internalDependencies"] = [];
    const externalDependencies = new Set<string>();

    for (const file of analyses) {
      for (const sourceImport of file.imports) {
        delete sourceImport.resolvedPath;
        const resolvedPath = this.resolveInternalImport(
          file.path,
          sourceImport.source,
          pathIndex,
        );

        if (resolvedPath) {
          sourceImport.resolvedPath = resolvedPath;
          internalDependencies.push({
            from: file.path,
            to: resolvedPath,
            source: sourceImport.source,
          });
        } else if (
          !sourceImport.source.startsWith(".") &&
          !sourceImport.source.startsWith("crate::")
        ) {
          externalDependencies.add(
            this.packageName(sourceImport.source, file.language),
          );
        }
      }
    }

    return {
      files: analyses,
      entryPoints: this.findEntryPoints(analyses),
      externalDependencies: Array.from(externalDependencies).sort(),
      internalDependencies,
    };
  }

  analyzeFile(file: WorkspaceFile): FileAnalysis {
    const lines = file.content.split(/\r?\n/);
    const imports: SourceImport[] = [];
    const symbols: SourceSymbol[] = [];
    const todos: TodoComment[] = [];
    let inGoImportBlock = false;
    let pythonImportBuffer: PythonImportBuffer | undefined;

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const lineNumber = index + 1;
      const trimmed = line.trim();
      let importHandled = false;

      if (file.language === "python") {
        if (pythonImportBuffer) {
          pythonImportBuffer.text = this.appendPythonImportLine(
            pythonImportBuffer.text,
            trimmed,
          );
          if (!this.pythonImportNeedsContinuation(trimmed, pythonImportBuffer.text)) {
            this.extractImports(
              pythonImportBuffer.text,
              pythonImportBuffer.line,
              file.language,
              imports,
            );
            pythonImportBuffer = undefined;
          }
          importHandled = true;
        } else if (this.startsPythonMultilineImport(trimmed)) {
          const normalized = this.normalizePythonImportLine(trimmed);
          if (this.pythonImportNeedsContinuation(trimmed, normalized)) {
            pythonImportBuffer = {
              line: lineNumber,
              text: normalized,
            };
          } else {
            this.extractImports(normalized, lineNumber, file.language, imports);
          }
          importHandled = true;
        }
      }

      if (!importHandled && file.language === "go") {
        if (/^import\s*\(\s*$/.test(trimmed)) {
          inGoImportBlock = true;
        } else if (inGoImportBlock && trimmed === ")") {
          inGoImportBlock = false;
        } else if (inGoImportBlock) {
          this.extractGoBlockImport(trimmed, lineNumber, imports);
        } else {
          this.extractImports(line, lineNumber, file.language, imports);
        }
      } else if (!importHandled) {
        this.extractImports(line, lineNumber, file.language, imports);
      }

      this.extractSymbols(line, lineNumber, file.language, symbols);
      this.extractTodos(line, lineNumber, file.language, todos);
    }

    if (pythonImportBuffer) {
      this.extractImports(
        pythonImportBuffer.text,
        pythonImportBuffer.line,
        file.language,
        imports,
      );
    }

    return {
      path: file.path,
      language: file.language,
      imports: this.uniqueImports(imports),
      symbols: this.uniqueSymbols(symbols),
      todos,
      description: this.extractStructuredFileDescription(file),
      referencedEnvironmentVariables:
        file.language === "python"
          ? this.extractPythonEnvironmentVariables(
              file.content,
              this.uniqueImports(imports),
            )
          : undefined,
    };
  }

  formatProjectContext(project: ProjectAnalysis): string {
    const fileSummaries = project.files.slice(0, 80).map((file) => {
      const exports = file.symbols
        .filter((symbol) => symbol.exported)
        .slice(0, 12)
        .map((symbol) => `${symbol.kind} ${symbol.name}`)
        .join(", ");
      const imports = file.imports
        .slice(0, 8)
        .map((sourceImport) =>
          sourceImport.resolvedPath
            ? `${sourceImport.source} -> ${sourceImport.resolvedPath}`
            : sourceImport.source,
        )
        .join(", ");

      return [
        `- ${file.path} (${file.language})`,
        exports ? `  exports: ${exports}` : "  exports: none detected",
        imports ? `  imports: ${imports}` : "  imports: none detected",
      ].join("\n");
    });

    const internalEdges = project.internalDependencies
      .slice(0, 80)
      .map((edge) => `- ${edge.from} -> ${edge.to}`)
      .join("\n");

    return [
      "Verified project map generated before documentation generation:",
      "",
      `Entry points: ${project.entryPoints.join(", ") || "none detected"}`,
      `External dependencies: ${
        project.externalDependencies.join(", ") || "none detected"
      }`,
      "",
      "Files and detected symbols:",
      fileSummaries.join("\n"),
      "",
      "Internal dependency links:",
      internalEdges || "none detected",
    ].join("\n");
  }

  buildDependencyIndex(project: ProjectAnalysis): FileDependencyIndex {
    const dependenciesByPath = new Map<
      string,
      ProjectAnalysis["internalDependencies"]
    >();
    const dependentsByPath = new Map<
      string,
      ProjectAnalysis["internalDependencies"]
    >();

    for (const edge of project.internalDependencies) {
      const dependencies = dependenciesByPath.get(edge.from) ?? [];
      dependencies.push(edge);
      dependenciesByPath.set(edge.from, dependencies);

      const dependents = dependentsByPath.get(edge.to) ?? [];
      dependents.push(edge);
      dependentsByPath.set(edge.to, dependents);
    }

    return { dependenciesByPath, dependentsByPath };
  }

  formatFileContext(
    file: FileAnalysis,
    project: ProjectAnalysis,
    dependencyIndex = this.buildDependencyIndex(project),
  ): string {
    const exports = file.symbols
      .filter((symbol) => symbol.exported)
      .map((symbol) => this.formatSymbol(symbol));
    const symbols = file.symbols.map((symbol) => this.formatSymbol(symbol));
    const imports = file.imports.map((sourceImport) => {
      const resolved = sourceImport.resolvedPath
        ? ` -> ${sourceImport.resolvedPath}`
        : "";
      const importedSymbols = sourceImport.symbols.length
        ? ` (${sourceImport.symbols.join(", ")})`
        : "";
      return `- line ${sourceImport.line}: ${sourceImport.source}${resolved}${importedSymbols}`;
    });
    const dependents = (dependencyIndex.dependentsByPath.get(file.path) ?? []).map(
      (edge) => `- ${edge.from}`,
    );
    const dependencies = (
      dependencyIndex.dependenciesByPath.get(file.path) ?? []
    ).map((edge) => `- ${edge.to}`);
    const todos = file.todos.map((todo) => `- line ${todo.line}: ${todo.text}`);

    return [
      "Verified file analysis from source code:",
      `File: ${file.path}`,
      `Language: ${file.language}`,
      "",
      "Detected exports:",
      exports.join("\n") || "none detected",
      "",
      "Detected symbols:",
      symbols.join("\n") || "none detected",
      "",
      "Detected imports:",
      imports.join("\n") || "none detected",
      "",
      "Internal dependencies:",
      dependencies.join("\n") || "none detected",
      "",
      "Known dependents:",
      dependents.join("\n") || "none detected",
      "",
      "TODO/FIXME/HACK comments:",
      todos.join("\n") || "none detected",
    ].join("\n");
  }

  private extractPythonEnvironmentVariables(
    content: string,
    imports: SourceImport[],
  ): string[] {
    const names = new Set<string>();
    const tokens = this.tokenizePythonEnvironmentSource(content);
    const directOsSymbols = new Set(
      imports
        .filter((sourceImport) => sourceImport.source === "os")
        .flatMap((sourceImport) => sourceImport.symbols),
    );
    const hasDirectGetenv = directOsSymbols.has("getenv");
    const hasDirectEnviron = directOsSymbols.has("environ");

    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];

      if (
        token.value === "os" &&
        tokens[index + 1]?.value === "." &&
        tokens[index + 2]?.value === "environ"
      ) {
        const afterEnviron = index + 3;

        if (
          tokens[afterEnviron]?.value === "[" &&
          tokens[afterEnviron + 1]?.type === "string" &&
          tokens[afterEnviron + 2]?.value === "]"
        ) {
          const name = tokens[afterEnviron + 1].value;
          if (this.isEnvironmentVariableName(name)) {
            names.add(name);
          }
          continue;
        }

        if (
          tokens[afterEnviron]?.value === "." &&
          tokens[afterEnviron + 1]?.value === "get" &&
          tokens[afterEnviron + 2]?.value === "(" &&
          tokens[afterEnviron + 3]?.type === "string"
        ) {
          const name = tokens[afterEnviron + 3].value;
          if (this.isEnvironmentVariableName(name)) {
            names.add(name);
          }
          continue;
        }
      }

      if (
        token.value === "os" &&
        tokens[index + 1]?.value === "." &&
        tokens[index + 2]?.value === "getenv" &&
        tokens[index + 3]?.value === "(" &&
        tokens[index + 4]?.type === "string"
      ) {
        const name = tokens[index + 4].value;
        if (this.isEnvironmentVariableName(name)) {
          names.add(name);
        }
      }

      if (
        hasDirectGetenv &&
        token.value === "getenv" &&
        tokens[index + 1]?.value === "(" &&
        tokens[index + 2]?.type === "string"
      ) {
        const name = tokens[index + 2].value;
        if (this.isEnvironmentVariableName(name)) {
          names.add(name);
        }
      }

      if (hasDirectEnviron && token.value === "environ") {
        if (
          tokens[index + 1]?.value === "[" &&
          tokens[index + 2]?.type === "string" &&
          tokens[index + 3]?.value === "]"
        ) {
          const name = tokens[index + 2].value;
          if (this.isEnvironmentVariableName(name)) {
            names.add(name);
          }
          continue;
        }

        if (
          tokens[index + 1]?.value === "." &&
          tokens[index + 2]?.value === "get" &&
          tokens[index + 3]?.value === "(" &&
          tokens[index + 4]?.type === "string"
        ) {
          const name = tokens[index + 4].value;
          if (this.isEnvironmentVariableName(name)) {
            names.add(name);
          }
        }
      }
    }

    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }

  private tokenizePythonEnvironmentSource(
    content: string,
  ): Array<{ type: "word" | "string" | "punct"; value: string }> {
    const tokens: Array<{
      type: "word" | "string" | "punct";
      value: string;
    }> = [];
    let index = 0;

    while (index < content.length) {
      const char = content[index];

      if (/\s/.test(char)) {
        index++;
        continue;
      }

      if (char === "#") {
        while (index < content.length && content[index] !== "\n") {
          index++;
        }
        continue;
      }

      const stringPrefix = content
        .slice(index)
        .match(/^(?:[rRuUbBfF]{0,2})(?:"""|'''|"|')/);
      if (stringPrefix) {
        const tokenText = stringPrefix[0];
        const delimiter = tokenText.endsWith('"""')
          ? '"""'
          : tokenText.endsWith("'''")
            ? "'''"
            : tokenText.endsWith('"')
              ? '"'
              : "'";
        index += tokenText.length;
        const valueStart = index;
        let value = "";

        while (index < content.length) {
          if (content.startsWith(delimiter, index)) {
            value = content.slice(valueStart, index);
            index += delimiter.length;
            break;
          }
          if (
            delimiter.length === 1 &&
            content[index] === "\\" &&
            index + 1 < content.length
          ) {
            index += 2;
            continue;
          }
          index++;
        }

        tokens.push({
          type: "string",
          value: this.decodeSimplePythonString(value),
        });
        continue;
      }

      const word = content.slice(index).match(/^[A-Za-z_]\w*/);
      if (word) {
        tokens.push({ type: "word", value: word[0] });
        index += word[0].length;
        continue;
      }

      if (".[](),".includes(char)) {
        tokens.push({ type: "punct", value: char });
      }
      index++;
    }

    return tokens;
  }

  private decodeSimplePythonString(value: string): string {
    return value
      .replace(/\\(["'\\])/g, "$1")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t");
  }

  private isEnvironmentVariableName(value: string): boolean {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
  }

  private extractStructuredFileDescription(
    file: WorkspaceFile,
  ): SourceDescription | undefined {
    switch (file.language) {
      case "python":
        return this.extractPythonModuleDocstring(file.content);
      case "rust":
        return this.extractRustModuleDocumentation(file.content);
      case "go":
        return this.extractGoPackageComment(file.content);
      default:
        return undefined;
    }
  }

  private extractPythonModuleDocstring(
    content: string,
  ): SourceDescription | undefined {
    const lines = content.split(/\r?\n/);
    let index = 0;

    if (lines[0]?.startsWith("#!")) {
      index++;
    }

    while (
      index < lines.length &&
      (!lines[index].trim() || lines[index].trimStart().startsWith("#"))
    ) {
      index++;
    }

    if (index >= lines.length) {
      return undefined;
    }

    const first = lines[index];
    const startMatch = first.match(
      /^\s*[rRuU]*(?:"""|''')/,
    );
    if (!startMatch) {
      return undefined;
    }

    const delimiter = startMatch[0].includes('"""') ? '"""' : "'''";
    const openingIndex = first.indexOf(delimiter);
    const collected: string[] = [];
    let remainder = first.slice(openingIndex + delimiter.length);
    const sameLineClose = remainder.indexOf(delimiter);

    if (sameLineClose >= 0) {
      remainder = remainder.slice(0, sameLineClose);
      const text = this.cleanDescriptionText(remainder);
      return text
        ? {
            text,
            source: "module-docstring",
            line: index + 1,
          }
        : undefined;
    }

    if (remainder) {
      collected.push(remainder);
    }

    for (let lineIndex = index + 1; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      const closeIndex = line.indexOf(delimiter);
      if (closeIndex >= 0) {
        collected.push(line.slice(0, closeIndex));
        const text = this.cleanDescriptionText(collected.join(" "));
        return text
          ? {
              text,
              source: "module-docstring",
              line: index + 1,
            }
          : undefined;
      }
      collected.push(line);
    }

    return undefined;
  }

  private extractRustModuleDocumentation(
    content: string,
  ): SourceDescription | undefined {
    const lines = content.split(/\r?\n/);
    const collected: string[] = [];
    let startLine: number | undefined;
    let started = false;

    for (let index = 0; index < lines.length; index++) {
      const trimmed = lines[index].trim();
      if (!started && !trimmed) {
        continue;
      }
      if (trimmed.startsWith("//!")) {
        started = true;
        startLine ??= index + 1;
        collected.push(trimmed.slice(3).trim());
        continue;
      }
      if (started && !trimmed) {
        collected.push("");
        continue;
      }
      break;
    }

    const text = this.cleanDescriptionText(collected.join(" "));
    return text && startLine
      ? {
          text,
          source: "file-comment",
          line: startLine,
        }
      : undefined;
  }

  private extractGoPackageComment(
    content: string,
  ): SourceDescription | undefined {
    const lines = content.split(/\r?\n/);
    const packageIndex = lines.findIndex((line) =>
      /^\s*package\s+[A-Za-z_]\w*/.test(line),
    );
    if (packageIndex <= 0) {
      return undefined;
    }

    const packageName =
      lines[packageIndex].match(/^\s*package\s+([A-Za-z_]\w*)/)?.[1];
    if (!packageName) {
      return undefined;
    }

    const collected: string[] = [];
    let startIndex = packageIndex;

    for (let index = packageIndex - 1; index >= 0; index--) {
      const trimmed = lines[index].trim();
      if (!trimmed.startsWith("//")) {
        break;
      }
      startIndex = index;
      collected.unshift(trimmed.slice(2).trim());
    }

    const text = this.cleanDescriptionText(collected.join(" "));
    if (!text || !new RegExp(`^Package\\s+${packageName}\\b`).test(text)) {
      return undefined;
    }

    return {
      text,
      source: "package-comment",
      line: startIndex + 1,
    };
  }

  private cleanDescriptionText(value: string): string {
    return String(value)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
  }

  private extractImports(
    line: string,
    lineNumber: number,
    language: string,
    imports: SourceImport[],
  ): void {
    const trimmed = line.trim();

    if (this.isJavaScriptLike(language)) {
      const namedReExportMatch = trimmed.match(
        /^export\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/,
      );
      if (namedReExportMatch) {
        imports.push({
          line: lineNumber,
          source: namedReExportMatch[2],
          symbols: this.extractImportedSymbols(namedReExportMatch[1]),
        });
        return;
      }

      const wildcardReExportMatch = trimmed.match(
        /^export\s+\*\s+from\s+["']([^"']+)["']/,
      );
      if (wildcardReExportMatch) {
        imports.push({
          line: lineNumber,
          source: wildcardReExportMatch[1],
          symbols: [],
        });
        return;
      }

      const fromMatch = trimmed.match(
        /^import\s+(?:type\s+)?(.+?)\s+from\s+["']([^"']+)["']/,
      );
      if (fromMatch) {
        imports.push({
          line: lineNumber,
          source: fromMatch[2],
          symbols: this.extractImportedSymbols(fromMatch[1]),
        });
        return;
      }

      const sideEffectMatch = trimmed.match(/^import\s+["']([^"']+)["']/);
      if (sideEffectMatch) {
        imports.push({
          line: lineNumber,
          source: sideEffectMatch[1],
          symbols: [],
        });
        return;
      }

      const requireMatch = trimmed.match(/require\(["']([^"']+)["']\)/);
      if (requireMatch) {
        imports.push({
          line: lineNumber,
          source: requireMatch[1],
          symbols: [],
        });
      }

      for (const dynamicMatch of trimmed.matchAll(
        /\bimport\(\s*["']([^"']+)["']\s*\)/g,
      )) {
        imports.push({
          line: lineNumber,
          source: dynamicMatch[1],
          symbols: [],
        });
      }
      return;
    }

    if (language === "python") {
      const fromMatch = trimmed.match(/^from\s+([\w.]+)\s+import\s+(.+)$/);
      if (fromMatch) {
        const symbols = this.extractPythonImportedSymbols(fromMatch[2]);
        if (/^\.+$/.test(fromMatch[1]) && symbols.length > 0) {
          for (const symbol of symbols) {
            if (symbol === "*") {
              continue;
            }
            imports.push({
              line: lineNumber,
              source: `${fromMatch[1]}${symbol}`,
              symbols: [symbol],
            });
          }
        } else {
          imports.push({
            line: lineNumber,
            source: fromMatch[1],
            symbols,
          });
        }
        return;
      }

      const importMatch = trimmed.match(/^import\s+([\w.,\s]+)/);
      if (importMatch) {
        for (const source of importMatch[1].split(",")) {
          const normalizedSource = source.trim().split(/\s+as\s+/i)[0].trim();
          if (normalizedSource) {
            imports.push({
              line: lineNumber,
              source: normalizedSource,
              symbols: [],
            });
          }
        }
      }
      return;
    }

    if (language === "go") {
      const match = trimmed.match(
        /^import\s+(?:(?:[A-Za-z_.][\w.]*)\s+)?["`]([^"`]+)["`]/,
      );
      if (match) {
        imports.push({ line: lineNumber, source: match[1], symbols: [] });
      }
      return;
    }

    if (language === "rust") {
      const useMatch = trimmed.match(/^use\s+([^;]+);/);
      if (useMatch) {
        this.extractRustUseImports(useMatch[1].trim(), lineNumber, imports);
        return;
      }

      const moduleMatch = trimmed.match(
        /^(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/,
      );
      if (moduleMatch) {
        imports.push({
          line: lineNumber,
          source: `./${moduleMatch[1]}`,
          symbols: [moduleMatch[1]],
        });
      }
      return;
    }

    if (language === "c" || language === "cpp") {
      const localIncludeMatch = trimmed.match(/^#\s*include\s*"([^"]+)"/);
      if (localIncludeMatch) {
        const source = localIncludeMatch[1];
        imports.push({
          line: lineNumber,
          source: source.startsWith(".") ? source : `./${source}`,
          symbols: [],
        });
        return;
      }

      const systemIncludeMatch = trimmed.match(/^#\s*include\s*<([^>]+)>/);
      if (systemIncludeMatch) {
        imports.push({
          line: lineNumber,
          source: systemIncludeMatch[1],
          symbols: [],
        });
      }
      return;
    }

    if (language === "java" || language === "kotlin") {
      const match = trimmed.match(/^import\s+([\w.*]+)/);
      if (match) {
        imports.push({ line: lineNumber, source: match[1], symbols: [] });
      }
    }
  }

  private extractSymbols(
    line: string,
    lineNumber: number,
    language: string,
    symbols: SourceSymbol[],
  ): void {
    const trimmed = line.trim();

    if (this.isJavaScriptLike(language)) {
      const arrowFunctionPattern =
        /^(export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:<[^>]+>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)(?:\s*:\s*[^=]+)?\s*=>/;
      if (arrowFunctionPattern.test(trimmed)) {
        this.addMatchSymbol(
          trimmed,
          lineNumber,
          arrowFunctionPattern,
          "function",
          symbols,
        );
        return;
      }

      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/,
        "function",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/,
        "class",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(export\s+)?interface\s+([A-Za-z_$][\w$]*)/,
        "interface",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(export\s+)?type\s+([A-Za-z_$][\w$]*)/,
        "type",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(export\s+)?enum\s+([A-Za-z_$][\w$]*)/,
        "enum",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
        "constant",
        symbols,
      );

      const methodPattern =
        /^(?:(?:public|private|protected|static|abstract|override|readonly|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]+>\s*)?\(([^)]*)\)\s*(?::\s*[^={]+)?\s*\{/;
      const methodMatch = trimmed.match(methodPattern);
      if (
        methodMatch &&
        !JAVASCRIPT_CONTROL_KEYWORDS.has(methodMatch[1].toLowerCase())
      ) {
        this.addMatchSymbol(
          trimmed,
          lineNumber,
          methodPattern,
          "method",
          symbols,
        );
      }
      return;
    }

    if (language === "python") {
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^class\s+([A-Za-z_]\w*)/,
        "class",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
        "function",
        symbols,
      );
      return;
    }

    if (language === "go") {
      const startIndex = symbols.length;
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(([^)]*)\)/,
        "function",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^type\s+([A-Za-z_]\w*)\s+struct/,
        "struct",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^type\s+([A-Za-z_]\w*)\s+interface/,
        "interface",
        symbols,
      );
      for (let symbolIndex = startIndex; symbolIndex < symbols.length; symbolIndex++) {
        symbols[symbolIndex].exported = /^[A-Z]/.test(symbols[symbolIndex].name);
      }
      return;
    }

    if (language === "rust") {
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
        "function",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/,
        "struct",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/,
        "enum",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        /^(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/,
        "trait",
        symbols,
      );
      return;
    }

    if (["java", "csharp", "c", "cpp"].includes(language)) {
      const startIndex = symbols.length;
      const modifiers =
        "(?:(?:public|private|protected|internal|static|abstract|final|sealed|partial|virtual|override|export)\\s+)*";
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        new RegExp(`^${modifiers}class\\s+([A-Za-z_]\\w*)`),
        "class",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        new RegExp(`^${modifiers}interface\\s+([A-Za-z_]\\w*)`),
        "interface",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        new RegExp(
          `^${modifiers}enum(?:\\s+(?:class|struct))?\\s+([A-Za-z_]\\w*)`,
        ),
        "enum",
        symbols,
      );
      this.addMatchSymbol(
        trimmed,
        lineNumber,
        new RegExp(`^${modifiers}struct\\s+([A-Za-z_]\\w*)`),
        "struct",
        symbols,
      );

      const firstWord = trimmed.match(/^([A-Za-z_]\w*)/)?.[1]?.toLowerCase();
      if (!firstWord || !TYPED_LANGUAGE_NON_METHOD_PREFIXES.has(firstWord)) {
        const methodPattern =
          /^(?:(?:public|private|protected|internal|static|final|virtual|override|abstract|async|synchronized|native|constexpr|inline|extern|friend|sealed|new|partial)\s+)*(?:[\w:<>,.?\[\]*&]+\s+)+([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?:const\s*)?(?:noexcept(?:\([^)]*\))?\s*)?(?:->\s*[\w:<>,.?\[\]*&]+\s*)?(?:\{|;|=>)/;
        this.addMatchSymbol(
          trimmed,
          lineNumber,
          methodPattern,
          "method",
          symbols,
        );
      }

      if (language === "java" || language === "csharp") {
        const isPublic = /^public\b/.test(trimmed);
        for (let symbolIndex = startIndex; symbolIndex < symbols.length; symbolIndex++) {
          symbols[symbolIndex].exported = isPublic;
        }
      }
      return;
    }

    this.addMatchSymbol(
      trimmed,
      lineNumber,
      /^(?:public|private|protected|internal|static|\s)*\s*(?:class|interface|enum)\s+([A-Za-z_]\w*)/,
      "class",
      symbols,
    );
    this.addMatchSymbol(
      trimmed,
      lineNumber,
      /^(?:public|private|protected|internal|static|final|\s)+[\w<>\[\],.?]+\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/,
      "method",
      symbols,
    );
  }

  private extractTodos(
    line: string,
    lineNumber: number,
    language: string,
    todos: TodoComment[],
  ): void {
    const commentText = this.extractCommentText(line, language);
    if (!commentText) {
      return;
    }

    const match = commentText.match(/\b(TODO|FIXME|HACK)\b[:\s-]*(.+)$/i);
    if (match) {
      todos.push({
        line: lineNumber,
        text: `${match[1].toUpperCase()}: ${match[2]
          .replace(/\*\/\s*$/, "")
          .replace(/-->\s*$/, "")
          .trim()}`,
      });
    }
  }

  private extractCommentText(line: string, language: string): string | undefined {
    const trimmed = line.trim();
    if (trimmed.startsWith("*")) {
      return trimmed.slice(1).trim();
    }

    const markers = this.commentMarkersForLanguage(language);
    const match = this.findCommentMarkerOutsideQuotes(line, markers);
    return match
      ? line.slice(match.index + match.marker.length).trim()
      : undefined;
  }

  private commentMarkersForLanguage(language: string): string[] {
    if (
      this.isJavaScriptLike(language) ||
      [
        "java",
        "kotlin",
        "go",
        "rust",
        "c",
        "cpp",
        "csharp",
        "swift",
      ].includes(language)
    ) {
      return ["//", "/*"];
    }
    if (["python", "ruby", "shell", "yaml"].includes(language)) {
      return ["#"];
    }
    if (language === "php") {
      return ["//", "#", "/*"];
    }
    if (language === "sql") {
      return ["--"];
    }
    if (language === "prisma") {
      return ["//"];
    }
    if (language === "graphql") {
      return ["#"];
    }
    if (language === "html" || language === "xml") {
      return ["<!--"];
    }
    if (language === "css" || language === "scss") {
      return ["/*"];
    }
    return [];
  }

  private findCommentMarkerOutsideQuotes(
    value: string,
    markers: string[],
  ): { index: number; marker: string } | undefined {
    let quote: "\"" | "'" | "`" | undefined;
    let escaped = false;

    for (let index = 0; index < value.length; index++) {
      const char = value[index];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (quote) {
        if (char === "\\") {
          escaped = true;
        } else if (char === quote) {
          quote = undefined;
        }
        continue;
      }
      if (char === "\"" || char === "'" || char === "`") {
        quote = char;
        continue;
      }

      for (const marker of markers) {
        if (!value.startsWith(marker, index)) {
          continue;
        }
        if (
          (marker === "#" || marker === "--") &&
          index > 0 &&
          !/\s/.test(value[index - 1])
        ) {
          continue;
        }
        return { index, marker };
      }
    }

    return undefined;
  }

  private addMatchSymbol(
    line: string,
    lineNumber: number,
    pattern: RegExp,
    kind: SourceSymbolKind,
    symbols: SourceSymbol[],
  ): void {
    const match = line.match(pattern);
    if (!match) {
      return;
    }

    const exported = /^\s*(export|pub)\b/.test(line);
    const name = match
      .slice(1)
      .find((value) => /^[A-Za-z_$][\w$]*$/.test(value ?? ""));
    if (!name) {
      return;
    }

    symbols.push({
      name,
      kind,
      line: lineNumber,
      exported,
      signature: line.substring(0, 180),
    });
  }

  private extractImportedSymbols(importClause: string): string[] {
    const symbols = new Set<string>();
    const segments = importClause.replace(/[{}]/g, "").split(",");

    for (const value of segments) {
      const segment = value.trim().replace(/^type\s+/, "");
      if (!segment) {
        continue;
      }

      const namespaceMatch = segment.match(
        /^\*\s+as\s+([A-Za-z_$][\w$]*)$/,
      );
      if (namespaceMatch) {
        symbols.add(namespaceMatch[1]);
        continue;
      }

      const original = segment.split(/\s+as\s+/)[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(original) && original !== "type") {
        symbols.add(original);
      }
    }

    return Array.from(symbols);
  }

  private extractPythonImportedSymbols(importClause: string): string[] {
    return importClause
      .replace(/[()]/g, "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => value.split(/\s+as\s+/i)[0].trim())
      .filter(Boolean);
  }

  private startsPythonMultilineImport(trimmed: string): boolean {
    return /^(?:from\s+[\w.]+\s+import|import\s+)/.test(trimmed) &&
      (trimmed.endsWith("\\") || this.hasUnclosedParentheses(trimmed));
  }

  private normalizePythonImportLine(value: string): string {
    return value.replace(/\\\s*$/, "").trim();
  }

  private appendPythonImportLine(current: string, next: string): string {
    return `${current} ${this.normalizePythonImportLine(next)}`.trim();
  }

  private pythonImportNeedsContinuation(
    rawLine: string,
    combinedValue: string,
  ): boolean {
    return rawLine.trimEnd().endsWith("\\") ||
      this.hasUnclosedParentheses(combinedValue);
  }

  private hasUnclosedParentheses(value: string): boolean {
    let depth = 0;
    for (const character of value) {
      if (character === "(") {
        depth++;
      } else if (character === ")") {
        depth = Math.max(0, depth - 1);
      }
    }
    return depth > 0;
  }

  private extractRustUseImports(
    useTarget: string,
    lineNumber: number,
    imports: SourceImport[],
  ): void {
    for (const expanded of this.expandRustUseTargets(useTarget)) {
      let target = expanded.trim();
      if (!target) {
        continue;
      }

      target = target.split(/\s+as\s+/)[0].trim();
      const isGlob = target.endsWith("::*");
      if (isGlob) {
        target = target.slice(0, -3);
      }
      if (!target || target === "self") {
        continue;
      }

      const source = target.startsWith("self::")
        ? `./${target.slice("self::".length).replace(/::/g, "/")}`
        : target.startsWith("super::")
          ? `../${target.slice("super::".length).replace(/::/g, "/")}`
          : target;
      const symbol = target.split("::").pop() ?? target;
      imports.push({
        line: lineNumber,
        source,
        symbols: isGlob || symbol === "*" ? [] : [symbol],
      });
    }
  }

  private expandRustUseTargets(value: string): string[] {
    const openIndex = value.indexOf("{");
    if (openIndex < 0) {
      return [value];
    }

    const closeIndex = this.findMatchingBrace(value, openIndex);
    if (closeIndex < 0) {
      return [value];
    }

    const prefix = value.slice(0, openIndex);
    const suffix = value.slice(closeIndex + 1);
    const inner = value.slice(openIndex + 1, closeIndex);
    return this.splitTopLevel(inner).flatMap((part) =>
      this.expandRustUseTargets(`${prefix}${part.trim()}${suffix}`),
    );
  }

  private findMatchingBrace(value: string, openIndex: number): number {
    let depth = 0;
    for (let index = openIndex; index < value.length; index++) {
      if (value[index] === "{") {
        depth++;
      } else if (value[index] === "}") {
        depth--;
        if (depth === 0) {
          return index;
        }
      }
    }
    return -1;
  }

  private splitTopLevel(value: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index < value.length; index++) {
      if (value[index] === "{") {
        depth++;
      } else if (value[index] === "}") {
        depth--;
      } else if (value[index] === "," && depth === 0) {
        parts.push(value.slice(start, index));
        start = index + 1;
      }
    }
    parts.push(value.slice(start));
    return parts.filter((part) => part.trim().length > 0);
  }

  private extractGoBlockImport(
    trimmed: string,
    lineNumber: number,
    imports: SourceImport[],
  ): void {
    const match = trimmed.match(
      /^(?:(?:[A-Za-z_.][\w.]*)\s+)?["`]([^"`]+)["`]/,
    );
    if (match) {
      imports.push({ line: lineNumber, source: match[1], symbols: [] });
    }
  }

  private uniqueImports(imports: SourceImport[]): SourceImport[] {
    const seen = new Set<string>();
    return imports.filter((sourceImport) => {
      const key = `${sourceImport.source}:${sourceImport.line}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  private uniqueSymbols(symbols: SourceSymbol[]): SourceSymbol[] {
    const seen = new Set<string>();
    return symbols.filter((symbol) => {
      const key = `${symbol.name}:${symbol.kind}:${symbol.line}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  private findEntryPoints(files: FileAnalysis[]): string[] {
    return files
      .filter((file) => this.isLanguageEntryPoint(file))
      .map((file) => file.path)
      .sort();
  }

  private isLanguageEntryPoint(file: FileAnalysis): boolean {
    const fileName = path.posix.basename(this.normalize(file.path)).toLowerCase();

    if (this.isJavaScriptLike(file.language)) {
      return /^(index|main|app|server|extension)\.(?:[cm]?[jt]sx?)$/.test(fileName);
    }

    switch (file.language) {
      case "python":
        return /^(?:__main__|main|app|manage|wsgi|asgi)\.py$/.test(fileName);
      case "go":
        return fileName === "main.go";
      case "rust":
        return fileName === "main.rs" || fileName === "lib.rs";
      case "java":
        return fileName === "main.java" || fileName === "application.java";
      case "kotlin":
        return fileName === "main.kt" || fileName === "application.kt";
      case "csharp":
        return fileName === "program.cs" || fileName === "startup.cs";
      case "c":
        return fileName === "main.c";
      case "cpp":
        return /^(?:main)\.(?:cc|cpp|cxx)$/.test(fileName);
      case "php":
        return fileName === "index.php";
      case "ruby":
        return fileName === "main.rb" || fileName === "app.rb";
      case "swift":
        return fileName === "main.swift";
      case "shell":
        return fileName === "main.sh";
      default:
        return false;
    }
  }

  private resolveInternalImport(
    fromPath: string,
    importSource: string,
    pathIndex: Set<string>,
  ): string | undefined {
    const normalizedFromPath = this.normalize(fromPath);
    if (normalizedFromPath.endsWith(".rs") && importSource.startsWith("crate::")) {
      return this.resolveRustCrateImport(
        normalizedFromPath,
        importSource,
        pathIndex,
      );
    }

    if (!importSource.startsWith(".")) {
      return undefined;
    }

    const baseDir = path.posix.dirname(normalizedFromPath);
    const basePaths = new Set<string>([
      this.resolveRelativeBasePath(baseDir, importSource),
    ]);

    if (normalizedFromPath.endsWith(".rs")) {
      const stem = path.posix.basename(normalizedFromPath, ".rs");
      if (!new Set(["lib", "main", "mod"]).has(stem)) {
        const nestedModuleDir = path.posix.join(baseDir, stem);
        basePaths.add(this.resolveRelativeBasePath(nestedModuleDir, importSource));
      }
    }

    const candidates: string[] = [];
    for (const basePath of basePaths) {
      candidates.push(basePath);
      for (const extension of INTERNAL_IMPORT_EXTENSIONS) {
        candidates.push(`${basePath}.${extension}`);
      }
      candidates.push(
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
        `${basePath}/index.js`,
        `${basePath}/index.jsx`,
        `${basePath}/__init__.py`,
        `${basePath}/mod.rs`,
      );
    }

    return candidates.find((candidate) => pathIndex.has(candidate));
  }

  private resolveRustCrateImport(
    fromPath: string,
    importSource: string,
    pathIndex: Set<string>,
  ): string | undefined {
    const segments = fromPath.split("/");
    const srcIndex = segments.lastIndexOf("src");
    const crateRoot =
      srcIndex >= 0
        ? segments.slice(0, srcIndex + 1).join("/")
        : path.posix.dirname(fromPath);
    const moduleParts = importSource
      .slice("crate::".length)
      .split("::")
      .filter(Boolean);

    for (let length = moduleParts.length; length > 0; length--) {
      const basePath = this.normalize(
        path.posix.join(crateRoot, ...moduleParts.slice(0, length)),
      );
      const candidates = [basePath, `${basePath}.rs`, `${basePath}/mod.rs`];
      const resolved = candidates.find((candidate) => pathIndex.has(candidate));
      if (resolved) {
        return resolved;
      }
    }

    return undefined;
  }

  private resolveRelativeBasePath(baseDir: string, importSource: string): string {
    const pythonRelative = importSource.match(/^(\.+)([A-Za-z_]?[\w.]*)$/);
    if (pythonRelative && !importSource.includes("/")) {
      let targetDir = baseDir;
      const parentLevels = Math.max(0, pythonRelative[1].length - 1);
      for (let level = 0; level < parentLevels; level++) {
        targetDir = path.posix.dirname(targetDir);
      }
      const modulePath = pythonRelative[2].replace(/\./g, "/");
      return this.normalize(
        modulePath ? path.posix.join(targetDir, modulePath) : targetDir,
      );
    }

    return this.normalize(path.posix.join(baseDir, importSource));
  }

  protected packageName(importSource: string, language?: string): string {
    if (language === "python") {
      return importSource.split(".")[0];
    }
    if (language === "rust") {
      return importSource.split("::")[0];
    }
    if (language === "java" || language === "kotlin") {
      const segments = importSource.replace(/\.\*$/, "").split(".").filter(Boolean);
      if (segments.length === 0) {
        return importSource;
      }
      if (["java", "javax", "kotlin", "android", "androidx"].includes(segments[0])) {
        return segments[0];
      }
      if (["com", "org", "io", "net"].includes(segments[0]) && segments.length > 1) {
        return segments.slice(0, 2).join(".");
      }
      return segments[0];
    }
    if (language === "c" || language === "cpp") {
      return importSource.split(/[\\/]/)[0];
    }
    if (importSource.startsWith("@")) {
      return importSource.split("/").slice(0, 2).join("/");
    }
    return importSource.split("/")[0];
  }

  private isJavaScriptLike(language: string): boolean {
    return [
      "typescript",
      "typescriptreact",
      "javascript",
      "javascriptreact",
    ].includes(language);
  }

  private formatSymbol(symbol: SourceSymbol): string {
    const exported = symbol.exported ? " exported" : "";
    return `- line ${symbol.line}:${exported} ${symbol.kind} ${symbol.name} (${symbol.signature})`;
  }

  private normalize(filePath: string): string {
    return filePath.replace(/\\/g, "/");
  }
}
