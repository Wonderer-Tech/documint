import {CodeSearchCollector,unavailableCodeSearch} from "./codeSearchFacts";
import { emptySecurity, type SecurityFacts } from "./securityFacts";
import type { DependencyFacts } from "./dependencyFacts";
import { deadUnavailable, type DeadFacts } from "./deadCode";
import { analyzeBabelComplexity } from "./babelComplexity";
import { unavailableComplexity, type ComplexityFacts } from "./complexity";
import { collectCallFacts, type CallFacts } from "./jsCallGraph";
import { functionFlow, type Flow } from "./sourceFlows";
import { parse, type ParserOptions } from "@babel/parser";
import type * as t from "@babel/types";
import type { WorkspaceFile } from "../types";
import type {
  FileAnalysis,
  SourceDescription,
  SourceImport,
  SourceSymbol,
  SourceSymbolKind,
  TodoComment,
} from "./sourceAnalyzer";

const JAVASCRIPT_LIKE_EXTENSIONS = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs",
]);

export function isJavaScriptLikeWorkspaceFile(file: WorkspaceFile): boolean {
  const extension = file.path.split(".").pop()?.toLowerCase() ?? "";
  return JAVASCRIPT_LIKE_EXTENSIONS.has(extension);
}

export function analyzeJavaScriptLikeFile(file: WorkspaceFile): FileAnalysis {
  // TypeScript 7 supplies the build checker. The runtime parser is portable JS,
  // so source analysis does not launch a native compiler in the extension host.
  const parsed = parseSource(file);
  const imports: SourceImport[] = [];
  const symbols: SourceSymbol[] = [];
  const environment = new Set<string>();
  let documentationSource=file.content;
  let searchCollector=new CodeSearchCollector();
  const complete=!!parsed&&parsed.end===file.content.length&&!(parsed as t.File & {errors?:unknown[]}).errors?.length;

  const flows: Flow[] = [];
  let callFacts: CallFacts | undefined;
  let dependencyFacts: DependencyFacts | undefined;
  let securityFacts:SecurityFacts=emptySecurity("unavailable","Babel AST","Complete parser/binding analysis unavailable.");
  let deadCode: DeadFacts = deadUnavailable("Complete Babel syntax/binding analysis unavailable.");
  let complexity: ComplexityFacts = unavailableComplexity("Incomplete or unsupported JavaScript/TypeScript syntax.");
  if (parsed) {
    // Do not publish call edges from recovered or incomplete syntax.
    if (parsed.end === file.content.length && !(parsed as t.File & { errors?: unknown[] }).errors?.length) {
      complexity = analyzeBabelComplexity(parsed.program);
      searchCollector=new CodeSearchCollector(complexity.routines);
      try { const { deadCode: facts, dependencyFacts: dependencies, securityFacts: security, securityRedactions, ...calls } = collectCallFacts(parsed.program, file.path); callFacts = calls; deadCode = facts; dependencyFacts = dependencies; securityFacts = security; documentationSource=maskCredentialLiterals(file.content,securityRedactions); }
      catch (error) { if (!(error instanceof RangeError)) throw error; }
    }
    const explicitExportNames = collectExplicitExportNames(parsed.program);
    for (const statement of parsed.program.body) {
      collectStaticImport(statement, imports);
      collectExplicitExportSymbols(statement, documentationSource, symbols);
      collectTopLevelSymbols(statement, documentationSource, symbols, explicitExportNames);
    }
    visitNodes(parsed.program, (node, parent) => {
      if(complete&&(node.type==="Identifier"||node.type==="JSXIdentifier"))searchCollector.add(node.name,node.loc?.start.line??1);
      if (flows.length < 100) {
        const flow = functionFlow(node, parent, file.path);
        if (flow) flows.push(flow);
      }
      collectDynamicImport(node, imports);
      collectEnvironmentReference(node, environment);
    });
  }

  const uniqueFileSymbols = uniqueSymbols(symbols);
  return {
    ...(callFacts ? { callFacts } : {}),
    complexity,
    searchFacts:complete?{...searchCollector.facts,...(complexity.omitted?{partial:true}:{})}:unavailableCodeSearch(),
    deadCode,
    securityFacts,
    ...(dependencyFacts ? { dependencyFacts } : {}),
    ...(flows.length ? { flows } : {}),
    ...(parsed && parsed.end === file.content.length && !(parsed as t.File & { errors?: unknown[] }).errors?.length &&
      !parsed.program.directives.length && parsed.program.body.every(statement => {
        if (statement.type === "ImportDeclaration") return statement.importKind === "type";
        if (statement.type === "ExportAllDeclaration") return statement.exportKind === "type";
        if (statement.type === "ExportNamedDeclaration" && statement.exportKind === "type") return true;
        const decl = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
        return decl?.type === "TSTypeAliasDeclaration" || decl?.type === "TSInterfaceDeclaration" ||
          decl?.type === "TSDeclareFunction" || decl?.type === "EmptyStatement";
      }) ? { declarationsOnly: true } : {}),
    path: file.path,
    language: file.language,
    imports: uniqueImports(imports.sort((a, b) => a.line - b.line)),
    symbols: uniqueFileSymbols,
    todos: collectTodoComments(parsed?.comments ?? []),
    description:
      (parsed && extractExplicitFileDescription(parsed)) ??
      inferSingleExportDescription(uniqueFileSymbols),
    referencedEnvironmentVariables:
      Array.from(environment).sort((a, b) => a.localeCompare(b)),
  };
}

// Preserve Babel offsets and line positions while preventing recognized
// credential literal values from entering generated symbol signatures.
function maskCredentialLiterals(content:string,ranges:{start:number;end:number}[]):string{
  if(!ranges.length)return content;
  const chunks:string[]=[];let offset=0;
  for(const r of [...ranges].sort((a,b)=>a.start-b.start)){
    if(r.start<offset||r.end<=r.start||r.end>content.length)continue;
    chunks.push(content.slice(offset,r.start+1),content.slice(r.start+1,r.end-1).replace(/[^\r\n]/g,"*"),content.slice(r.end-1,r.end));
    offset=r.end;
  }
  chunks.push(content.slice(offset));return chunks.join("");
}
export function parseSource(file: WorkspaceFile): t.File | undefined {
  const extension = file.path.split(".").pop()?.toLowerCase() ?? "";
  const typed = ["ts", "tsx", "mts", "cts"].includes(extension);
  const plugins: NonNullable<ParserOptions["plugins"]> = [
    "decorators-legacy", "decoratorAutoAccessors", "deferredImportEvaluation",
  ];
  if (typed) plugins.push(["typescript", { dts: /\.d\.[cm]?ts$/i.test(file.path) }]);
  if (["tsx", "jsx", "js", "mjs", "cjs"].includes(extension)) plugins.push("jsx");
  const options: ParserOptions = {
    sourceType: "unambiguous",
    sourceFilename: file.path,
    errorRecovery: true,
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
    allowUndeclaredExports: true,
    plugins,
  };
  const standardDecorators: ParserOptions = {
    ...options,
    plugins: plugins.map((plugin) => plugin === "decorators-legacy" ? "decorators" : plugin),
  };

  let end = file.content.length;
  // Recoverable errors retain Babel's structural tree. An unfinished string or
  // declaration can still throw: retry only exact prefixes ending on earlier
  // lines, with a fixed work bound. Never parse suffixes as module-level code or
  // invent facts from regex matches. An unparseable file must not abort a scan.
  for (let attempt = 0; attempt < 12; attempt++) {
    let furthestError = 0;
    for (const dialect of [options, standardDecorators]) {
      try {
        return parse(file.content.slice(0, end), dialect);
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          // Deeply nested or oversized malformed input can exhaust parser stack.
          if (error instanceof RangeError) return undefined;
          throw error;
        }
        const position = "pos" in error && typeof error.pos === "number"
          ? Math.min(end, error.pos)
          : end;
        furthestError = Math.max(furthestError, position);
      }
    }
    end = file.content.lastIndexOf("\n", Math.max(0, furthestError - 1));
    if (end <= 0) return undefined;
  }
  return undefined;
}

function collectStaticImport(statement: t.Statement, imports: SourceImport[]): void {
  if (statement.type === "ImportDeclaration") {
    imports.push({
      source: statement.source.value,
      line: lineOf(statement),
      symbols: uniqueStrings(statement.specifiers.map((specifier) =>
        specifier.type === "ImportSpecifier"
          ? namedText(specifier.imported)
          : specifier.local.name,
      )),
    });
  } else if (
    (statement.type === "ExportNamedDeclaration" || statement.type === "ExportAllDeclaration") &&
    statement.source
  ) {
    imports.push({
      source: statement.source.value,
      line: lineOf(statement),
      symbols: statement.type === "ExportNamedDeclaration"
        ? uniqueStrings(statement.specifiers.map((specifier) =>
            specifier.type === "ExportSpecifier"
              ? namedText(specifier.local)
              : namedText(specifier.exported),
          ))
        : [],
    });
  } else if (
    statement.type === "TSImportEqualsDeclaration" &&
    statement.moduleReference.type === "TSExternalModuleReference"
  ) {
    imports.push({
      source: statement.moduleReference.expression.value,
      line: lineOf(statement),
      symbols: [statement.id.name],
    });
  }
}

function collectDynamicImport(node: t.Node, imports: SourceImport[]): void {
  let argument: t.Node | null | undefined;
  if (node.type === "ImportExpression") {
    argument = node.source;
  } else if (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "require"
  ) {
    argument = node.arguments[0];
  }
  const source = argument && staticString(argument);
  if (source !== undefined && source !== null) {
    imports.push({ source, line: lineOf(node), symbols: [] });
  }
}

function collectEnvironmentReference(node: t.Node, names: Set<string>): void {
  if (node.type !== "MemberExpression" && node.type !== "OptionalMemberExpression") return;
  const object = node.object;
  if (object.type !== "MemberExpression" && object.type !== "OptionalMemberExpression") return;
  if (object.computed || object.property.type !== "Identifier" || object.property.name !== "env") return;
  const processEnv = object.object.type === "Identifier" && object.object.name === "process";
  const importMetaEnv = object.object.type === "MetaProperty" &&
    object.object.meta.name === "import" && object.object.property.name === "meta";
  if (!processEnv && !importMetaEnv) return;
  if (!node.computed && node.property.type === "Identifier") {
    names.add(node.property.name);
    return;
  }
  const name = node.computed && processEnv ? staticString(node.property) : undefined;
  if (name && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) names.add(name);
}

function staticString(node: t.Node): string | undefined {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

const NON_CHILD_KEYS = new Set([
  "loc", "extra", "leadingComments", "innerComments", "trailingComments",
  "comments", "tokens", "errors",
]);

function visitNodes(root: t.Node, visit: (node: t.Node, parent?: t.Node) => void): void {
  const stack: { node: t.Node; parent?: t.Node }[] = [{ node: root }];
  while (stack.length > 0) {
    const { node, parent } = stack.pop()!;
    visit(node, parent);
    const children: t.Node[] = [];
    for (const [key, value] of Object.entries(node)) {
      if (NON_CHILD_KEYS.has(key)) continue;
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) children.push(item);
      } else if (isNode(value)) {
        children.push(value);
      }
    }
    for (let index = children.length - 1; index >= 0; index--) stack.push({ node: children[index], parent: node });
  }
}

function isNode(value: unknown): value is t.Node {
  return value !== null && typeof value === "object" &&
    "type" in value && typeof value.type === "string";
}

function collectTodoComments(comments: t.Comment[]): TodoComment[] {
  const todos: TodoComment[] = [];
  for (const comment of comments) {
    comment.value.split(/\r?\n/).forEach((rawLine, index) => {
      const line = rawLine.replace(/^\s*\*\s?/, "").trim();
      const match = line.match(/\b(TODO|FIXME|HACK)\b[:\s-]*(.+)$/i);
      if (match) todos.push({
        line: (comment.loc?.start.line ?? 1) + index,
        text: `${match[1].toUpperCase()}: ${match[2].trim()}`,
      });
    });
  }
  return todos;
}

function extractExplicitFileDescription(parsed: t.File): SourceDescription | undefined {
  const boundary = Math.min(
    parsed.program.body[0]?.start ?? Infinity,
    parsed.program.directives[0]?.start ?? Infinity,
  );
  for (const comment of parsed.comments ?? []) {
    if ((comment.start ?? 0) >= boundary) break;
    if (comment.type !== "CommentBlock" || !comment.value.startsWith("*") ||
      !/@(?:file|module)\b/.test(comment.value)) continue;
    const text = cleanJSDocSummary(comment.value.slice(1));
    if (text) return { text, source: "file-comment", line: comment.loc?.start.line ?? 1 };
  }
  return undefined;
}

function declarationDescription(node: t.Node): SourceDescription | undefined {
  const comments = node.leadingComments ?? [];
  for (let index = comments.length - 1; index >= 0; index--) {
    const comment = comments[index];
    if (comment.type !== "CommentBlock" || !comment.value.startsWith("*")) continue;
    const text = cleanJSDocSummary(comment.value.slice(1));
    return text ? {
      text, source: "declaration-comment", line: comment.loc?.start.line ?? 1,
    } : undefined;
  }
  return undefined;
}

function cleanJSDocSummary(value: string): string {
  const lines = value.split(/\r?\n/).map((line) => line.replace(/^\s*\*\s?/, "").trim());
  const summary: string[] = [];
  for (const line of lines) {
    if (!line) {
      if (summary.length > 0) summary.push("");
      continue;
    }
    const fileTag = line.match(/^@(?:file|module)\b\s*(.*)$/);
    if (fileTag) {
      if (fileTag[1]) summary.push(fileTag[1]);
      continue;
    }
    if (line.startsWith("@")) break;
    summary.push(line);
  }
  return summary.join(" ").replace(/\s+/g, " ").trim().slice(0, 500);
}

function inferSingleExportDescription(symbols: SourceSymbol[]): SourceDescription | undefined {
  const exported = symbols.filter((symbol) => symbol.exported && symbol.scope === "module");
  return exported.length === 1 && exported[0].description
    ? { ...exported[0].description, source: "declaration-comment" }
    : undefined;
}

function collectExplicitExportNames(program: t.Program): Set<string> {
  const exported = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === "ExportNamedDeclaration" && !statement.source) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ExportSpecifier") exported.add(namedText(specifier.local));
      }
    } else if (statement.type === "ExportDefaultDeclaration" && statement.declaration.type === "Identifier") {
      exported.add(statement.declaration.name);
    }
  }
  return exported;
}

function collectExplicitExportSymbols(
  statement: t.Statement,
  content: string,
  symbols: SourceSymbol[],
): void {
  if (statement.type !== "ExportNamedDeclaration") return;
  for (const specifier of statement.specifiers) {
    const name = namedText(specifier.exported);
    if (specifier.type === "ExportSpecifier" && !statement.source && name === namedText(specifier.local)) continue;
    symbols.push({
      name, kind: "export", line: lineOf(specifier), exported: true,
      signature: normalizeSignature(sourceText(statement, content)), scope: "module",
      description: declarationDescription(statement),
    });
  }
}

function collectTopLevelSymbols(
  statement: t.Statement,
  content: string,
  symbols: SourceSymbol[],
  explicitExportNames: Set<string>,
): void {
  const exported = statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration";
  const declaration = exported ? statement.declaration : statement;
  if (!declaration) return;
  let kind: SourceSymbolKind;
  switch (declaration.type) {
    case "FunctionDeclaration":
    case "TSDeclareFunction": kind = "function"; break;
    case "ClassDeclaration": kind = "class"; break;
    case "TSInterfaceDeclaration": kind = "interface"; break;
    case "TSTypeAliasDeclaration": kind = "type"; break;
    case "TSEnumDeclaration": kind = "enum"; break;
    case "VariableDeclaration":
      collectVariables(declaration, statement, content, symbols, explicitExportNames, exported);
      return;
    default: return;
  }
  if (!declaration.id) return;
  const name = declaration.id.name;
  symbols.push({
    name, kind, line: lineOf(statement), exported: exported || explicitExportNames.has(name),
    signature: declarationSignature(declaration, content, statement.start), scope: "module",
    description: declarationDescription(statement) ?? declarationDescription(declaration),
  });
  if (declaration.type === "ClassDeclaration") collectClassMethods(declaration, content, symbols);
}

function collectVariables(
  declaration: t.VariableDeclaration,
  statement: t.Statement,
  content: string,
  symbols: SourceSymbol[],
  explicitExportNames: Set<string>,
  exported: boolean,
): void {
  const declarationKind: SourceSymbolKind = declaration.kind === "const" ? "constant" : "variable";
  for (const binding of declaration.declarations) {
    const names = bindingNames(binding.id);
    for (const name of names) {
      const initializer = binding.init;
      const kind: SourceSymbolKind = binding.id.type === "Identifier" && initializer &&
        (initializer.type === "ArrowFunctionExpression" || initializer.type === "FunctionExpression")
        ? "function" : declarationKind;
      symbols.push({
        name, kind, line: lineOf(binding), exported: exported || explicitExportNames.has(name),
        signature: binding.id.type === "Identifier"
          ? variableSignature(declaration, binding, content, exported)
          : normalizeSignature(sourceText(statement, content)),
        scope: "module",
        description: declaration.declarations.length === 1 && names.length === 1
          ? declarationDescription(statement) ?? declarationDescription(declaration)
          : undefined,
      });
    }
  }
}

function collectClassMethods(declaration: t.ClassDeclaration, content: string, symbols: SourceSymbol[]): void {
  for (const member of declaration.body.body) {
    if (member.type !== "ClassMethod" && member.type !== "TSDeclareMethod") continue;
    if (member.computed) continue;
    const name = propertyNameText(member.key);
    if (!name) continue;
    symbols.push({
      name, kind: "method", line: lineOf(member), exported: false,
      signature: declarationSignature(member, content), scope: "class",
      description: declarationDescription(member),
    });
  }
}

function declarationSignature(node: t.Node, content: string, start = node.start): string {
  let end = node.end;
  if ("body" in node && node.body && !Array.isArray(node.body) && "start" in node.body) {
    end = node.body.start;
  }
  return normalizeSignature(content.slice(start ?? 0, end ?? 0));
}

function variableSignature(
  declaration: t.VariableDeclaration,
  binding: t.VariableDeclarator,
  content: string,
  exported: boolean,
): string {
  const prefix = `${exported ? "export " : ""}${declaration.kind} ${sourceText(binding.id, content)}`;
  const initializer = binding.init;
  if (initializer?.type === "ArrowFunctionExpression" || initializer?.type === "FunctionExpression") {
    const end = initializer.body.type === "BlockStatement" ? initializer.body.start : initializer.end;
    return normalizeSignature(`${prefix} = ${content.slice(initializer.start ?? 0, end ?? 0)}`);
  }
  return normalizeSignature(prefix);
}

function bindingNames(node: t.Node): string[] {
  switch (node.type) {
    case "Identifier": return [node.name];
    case "AssignmentPattern": return bindingNames(node.left);
    case "RestElement": return bindingNames(node.argument);
    case "ObjectPattern": return node.properties.flatMap((property) =>
      bindingNames(property.type === "RestElement" ? property.argument : property.value));
    case "ArrayPattern": return node.elements.flatMap((element) => element ? bindingNames(element) : []);
    default: return [];
  }
}

function propertyNameText(node: t.Node): string | undefined {
  if (node.type === "Identifier") return node.name;
  if (node.type === "StringLiteral" || node.type === "NumericLiteral") return String(node.value);
  return undefined;
}

function namedText(node: t.Identifier | t.StringLiteral): string {
  return node.type === "Identifier" ? node.name : node.value;
}

function sourceText(node: t.Node, content: string): string {
  return content.slice(node.start ?? 0, node.end ?? 0);
}

function lineOf(node: t.Node): number {
  return node.loc?.start.line ?? 1;
}

function normalizeSignature(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/,\s*\)/g, ")")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*\{\s*$/, "")
    .replace(/;\s*$/, "")
    .trim()
    .slice(0, 400);
}

function uniqueImports(imports: SourceImport[]): SourceImport[] {
  const seen = new Set<string>();
  return imports.filter((sourceImport) => {
    const key = `${sourceImport.source}:${sourceImport.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueSymbols(symbols: SourceSymbol[]): SourceSymbol[] {
  const seen = new Set<string>();
  return symbols.filter((symbol) => {
    const key = `${symbol.name}:${symbol.kind}:${symbol.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}
