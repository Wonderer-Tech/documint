import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import type { WorkspaceFile } from "../src/types";

const analyzer = new SourceAnalyzer();

function file(
  path: string,
  language: string,
  content: string,
): WorkspaceFile {
  return { path, language, content };
}

test("TypeScript multiline imports preserve symbols and internal dependency resolution", () => {
  const project = analyzer.analyzeProject([
    file(
      "src/main.ts",
      "typescript",
      [
        "import {",
        "  alpha,",
        "  beta as renamedBeta,",
        "} from \"./dependency\";",
        "",
        "export const ready = true;",
      ].join("\n"),
    ),
    file(
      "src/dependency.ts",
      "typescript",
      [
        "export const alpha = 1;",
        "export const beta = 2;",
      ].join("\n"),
    ),
  ]);

  const main = project.files.find((item) => item.path === "src/main.ts");
  assert.ok(main);
  assert.deepEqual(main.imports, [
    {
      source: "./dependency",
      line: 1,
      symbols: ["alpha", "beta"],
      resolvedPath: "src/dependency.ts",
    },
  ]);
  assert.deepEqual(project.internalDependencies, [
    {
      from: "src/main.ts",
      to: "src/dependency.ts",
      source: "./dependency",
    },
  ]);
});

test("TypeScript AST detects exported abstract classes and class methods", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/providers/aiProvider.ts",
      "typescript",
      [
        "export interface AIProvider {",
        "  generate(): Promise<void>;",
        "}",
        "",
        "export abstract class BaseAIProvider implements AIProvider {",
        "  public abstract getMaxContextWindow(",
        "    model?: string,",
        "  ): number;",
        "",
        "  public async generate(): Promise<void> {",
        "    const temporary = 1;",
        "    void temporary;",
        "  }",
        "}",
      ].join("\n"),
    ),
  );

  const base = analysis.symbols.find(
    (symbol) => symbol.name === "BaseAIProvider",
  );
  assert.deepEqual(
    base && {
      kind: base.kind,
      exported: base.exported,
      scope: base.scope,
      signature: base.signature,
      line: base.line,
    },
    {
      kind: "class",
      exported: true,
      scope: "module",
      signature: "export abstract class BaseAIProvider implements AIProvider",
      line: 5,
    },
  );

  assert.equal(
    analysis.symbols.some((symbol) => symbol.name === "temporary"),
    false,
  );
  assert.equal(
    analysis.symbols.some(
      (symbol) =>
        symbol.name === "generate" &&
        symbol.kind === "method" &&
        symbol.scope === "class",
    ),
    true,
  );
});

test("TypeScript AST detects multiline functions and excludes function-local variables", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/example.ts",
      "typescript",
      [
        "const MODULE_LIMIT = 3;",
        "",
        "export async function buildDocumentation(",
        "  projectName: string,",
        "  fileCount: number,",
        "): Promise<string> {",
        "  const files = [];",
        "  let content = projectName;",
        "  return content + fileCount + files.length;",
        "}",
      ].join("\n"),
    ),
  );

  const fn = analysis.symbols.find(
    (symbol) => symbol.name === "buildDocumentation",
  );
  assert.ok(fn);
  assert.equal(fn.kind, "function");
  assert.equal(fn.exported, true);
  assert.equal(fn.scope, "module");
  assert.equal(fn.line, 3);
  assert.equal(
    fn.signature,
    "export async function buildDocumentation(projectName: string, fileCount: number): Promise<string>",
  );

  const moduleLimit = analysis.symbols.find(
    (symbol) => symbol.name === "MODULE_LIMIT",
  );
  assert.deepEqual(
    moduleLimit && {
      kind: moduleLimit.kind,
      exported: moduleLimit.exported,
      scope: moduleLimit.scope,
    },
    {
      kind: "constant",
      exported: false,
      scope: "module",
    },
  );

  assert.equal(
    analysis.symbols.some((symbol) => symbol.name === "files"),
    false,
  );
  assert.equal(
    analysis.symbols.some((symbol) => symbol.name === "content"),
    false,
  );
});

test("TypeScript AST honors explicit export lists for local declarations", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/public.ts",
      "typescript",
      [
        "const hiddenUntilExported = 1;",
        "function helper() {}",
        "export { hiddenUntilExported, helper };",
      ].join("\n"),
    ),
  );

  assert.equal(
    analysis.symbols.find((symbol) => symbol.name === "hiddenUntilExported")
      ?.exported,
    true,
  );
  assert.equal(
    analysis.symbols.find((symbol) => symbol.name === "helper")?.exported,
    true,
  );
});


test("DocuMint BaseAIProvider is detected from the real source file", () => {
  const source = readFileSync(
    "src/providers/aiProvider.ts",
    "utf8",
  );
  const analysis = analyzer.analyzeFile(
    file("src/providers/aiProvider.ts", "typescript", source),
  );

  const base = analysis.symbols.find(
    (symbol) => symbol.name === "BaseAIProvider",
  );
  assert.ok(base);
  assert.equal(base.kind, "class");
  assert.equal(base.exported, true);
  assert.equal(base.scope, "module");
});


test("TypeScript descriptions require explicit file docs or one documented export", () => {
  const explicit = analyzer.analyzeFile(
    file(
      "src/explicit.ts",
      "typescript",
      [
        "/**",
        " * Handles deterministic cache identity.",
        " * @file",
        " */",
        "export const CACHE_VERSION = 1;",
      ].join("\n"),
    ),
  );
  assert.deepEqual(explicit.description, {
    text: "Handles deterministic cache identity.",
    source: "file-comment",
    line: 1,
  });

  const single = analyzer.analyzeFile(
    file(
      "src/single.ts",
      "typescript",
      [
        "/** Creates provider instances from normalized names. */",
        "export class ProviderFactory {}",
      ].join("\n"),
    ),
  );
  assert.deepEqual(single.description, {
    text: "Creates provider instances from normalized names.",
    source: "declaration-comment",
    line: 1,
  });

  const ambiguous = analyzer.analyzeFile(
    file(
      "src/ambiguous.ts",
      "typescript",
      [
        "/** First exported API. */",
        "export function first() {}",
        "/** Second exported API. */",
        "export function second() {}",
      ].join("\n"),
    ),
  );
  assert.equal(ambiguous.description, undefined);
  assert.equal(
    ambiguous.symbols.find((symbol) => symbol.name === "first")?.description?.text,
    "First exported API.",
  );
});


test("TypeScript file tags can carry or precede the trusted file description", () => {
  const tagged = analyzer.analyzeFile(
    file(
      "src/tagged.ts",
      "typescript",
      [
        "/**",
        " * @file Provider selection helpers.",
        " */",
        "export const provider = \"openai\";",
      ].join("\n"),
    ),
  );
  assert.deepEqual(tagged.description, {
    text: "Provider selection helpers.",
    source: "file-comment",
    line: 1,
  });

  const standaloneTag = analyzer.analyzeFile(
    file(
      "src/tagged-later.ts",
      "typescript",
      [
        "/**",
        " * @module",
        " * Canonicalizes model metadata before caching.",
        " */",
        "export const value = 1;",
      ].join("\n"),
    ),
  );
  assert.deepEqual(standaloneTag.description, {
    text: "Canonicalizes model metadata before caching.",
    source: "file-comment",
    line: 1,
  });
});


test("TypeScript AST extracts only real static environment references", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/env.ts",
      "typescript",
      [
        'const fake = "process.env.NOT_REAL";',
        "// process.env.COMMENT_ONLY",
        "const api = process.env.API_URL;",
        'const token = process.env["API_TOKEN"];',
        "const vite = import.meta.env.VITE_PUBLIC_URL;",
        "const key = \"DYNAMIC\";",
        "const dynamic = process.env[key];",
      ].join("\n"),
    ),
  );

  assert.deepEqual(analysis.referencedEnvironmentVariables, [
    "API_TOKEN",
    "API_URL",
    "VITE_PUBLIC_URL",
  ]);
});


test("TypeScript AST records explicit export aliases without inventing export-star symbols", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/index.ts",
      "typescript",
      [
        "const helper = 1;",
        "export { helper as publicHelper };",
        'export { feature as renamedFeature } from "./feature";',
        'export * as shared from "./shared";',
        'export * from "./everything";',
      ].join("\n"),
    ),
  );

  assert.equal(
    analysis.symbols.find((symbol) => symbol.name === "helper")?.exported,
    true,
  );

  const exportSymbols = analysis.symbols
    .filter((symbol) => symbol.kind === "export")
    .map((symbol) => ({
      name: symbol.name,
      exported: symbol.exported,
      signature: symbol.signature,
    }));

  assert.deepEqual(exportSymbols, [
    {
      name: "publicHelper",
      exported: true,
      signature: "export { helper as publicHelper }",
    },
    {
      name: "renamedFeature",
      exported: true,
      signature: 'export { feature as renamedFeature } from "./feature"',
    },
    {
      name: "shared",
      exported: true,
      signature: 'export * as shared from "./shared"',
    },
  ]);

  assert.equal(
    analysis.symbols.some((symbol) => symbol.name === "everything"),
    false,
  );
});

test("TypeScript AST keeps top-level destructured bindings and export state", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/destructured.ts",
      "typescript",
      [
        "const source = { alpha: 1, beta: 2, nested: { gamma: 3 } };",
        "export const { alpha, beta: renamedBeta, nested: { gamma } } = source;",
        "const [first, , third] = [1, 2, 3];",
      ].join("\n"),
    ),
  );

  for (const name of ["alpha", "renamedBeta", "gamma"]) {
    const symbol = analysis.symbols.find((item) => item.name === name);
    assert.ok(symbol, name);
    assert.equal(symbol.kind, "constant");
    assert.equal(symbol.exported, true);
    assert.equal(symbol.scope, "module");
  }

  for (const name of ["first", "third"]) {
    const symbol = analysis.symbols.find((item) => item.name === name);
    assert.ok(symbol, name);
    assert.equal(symbol.kind, "constant");
    assert.equal(symbol.exported, false);
    assert.equal(symbol.scope, "module");
  }
});


test("TypeScript signatures collapse multiline formatting without body delimiters", () => {
  const analysis = analyzer.analyzeFile(
    file(
      "src/signatures.ts",
      "typescript",
      [
        "export const handler = (",
        "  value: string,",
        "  count: number,",
        "): string => {",
        "  return value.repeat(count);",
        "};",
      ].join("\n"),
    ),
  );

  const handler = analysis.symbols.find((symbol) => symbol.name === "handler");
  assert.ok(handler);
  assert.equal(
    handler.signature,
    "export const handler = (value: string, count: number): string =>",
  );
});

test("portable TSX analysis preserves source locations, export docs, and JSX boundaries", () => {
  const analysis = analyzer.analyzeFile(file("src/View.tsx", "typescriptreact", [
    'import type { Props } from "./props";',
    '/** Displays the supplied heading. */',
    'export default function View({ heading }: Props) {',
    '  const localOnly = process.env.VIEW_MODE;',
    '  return <main>TODO: ordinary JSX text<h1>{heading}</h1>{localOnly}</main>;',
    '}',
  ].join("\n")));
  assert.deepEqual(analysis.imports, [{ source: "./props", line: 1, symbols: ["Props"] }]);
  assert.deepEqual(analysis.symbols.map(({ name, kind, line, exported, signature }) =>
    ({ name, kind, line, exported, signature })), [{
    name: "View", kind: "function", line: 3, exported: true,
    signature: "export default function View({ heading }: Props)",
  }]);
  assert.deepEqual(analysis.description, {
    text: "Displays the supplied heading.", source: "declaration-comment", line: 2,
  });
  assert.deepEqual(analysis.todos, []);
  assert.deepEqual(analysis.referencedEnvironmentVariables, ["VIEW_MODE"]);
});

test("portable TS parser retains ambient and generic declaration signatures", () => {
  const analysis = analyzer.analyzeFile(file("src/contracts.d.mts", "typescript", [
    '/** Creates a result. */',
    'export declare function create<T extends { id: string }>(value: T): T;',
    'export interface Shape<T extends { id: string }> { value: T; }',
    'export enum Direction { Left, Right }',
    'export abstract class Reader {',
    '  /** Reads the source. */',
    '  public abstract read(value: string): Promise<string>;',
    '}',
  ].join("\n")));
  assert.equal(analysis.symbols.find((item) => item.name === "create")?.signature,
    "export declare function create<T extends { id: string }>(value: T): T");
  assert.equal(analysis.symbols.find((item) => item.name === "Shape")?.signature,
    "export interface Shape<T extends { id: string }>");
  assert.equal(analysis.symbols.find((item) => item.name === "Direction")?.signature,
    "export enum Direction");
  assert.deepEqual(analysis.symbols.find((item) => item.name === "read"), {
    name: "read", kind: "method", line: 7, exported: false,
    signature: "public abstract read(value: string): Promise<string>", scope: "class",
    description: { text: "Reads the source.", source: "declaration-comment", line: 6 },
  });
});

test("portable parser recognizes import attributes and only static dynamic sources", () => {
  const analysis = analyzer.analyzeFile(file("src/load.mts", "typescript", [
    'import data from "./data.json" with { type: "json" };',
    'import legacy = require("./legacy");',
    'const lazy = () => import(`./lazy`);',
    'const dependency = require(`./dependency`);',
    'const computed = () => import(`./${name}`);',
    'const dynamic = require(source);',
    'const fake = "require(\'not-real\')";',
    '// import("./comment-only")',
  ].join("\n")));
  assert.deepEqual(analysis.imports, [
    { source: "./data.json", line: 1, symbols: ["data"] },
    { source: "./legacy", line: 2, symbols: ["legacy"] },
    { source: "./lazy", line: 3, symbols: [] },
    { source: "./dependency", line: 4, symbols: [] },
  ]);
});

test("portable parser reads real template expressions but ignores comment-like literal content", () => {
  const analysis = analyzer.analyzeFile(file("src/comments.ts", "typescript", [
    'const text = `// TODO: not a comment process.env.FAKE ${process.env.REAL}`;',
    'const pattern = /TODO: no-comment/;',
    'const named = process.env[`API_TOKEN`];',
    'const optional = process?.env?.OPTIONAL;',
    'const computed = process.env[`PREFIX_${key}`];',
    '// FIXME: a real line comment',
    '/*',
    ' * TODO: a real block comment',
    ' */',
  ].join("\n")));
  assert.deepEqual(analysis.referencedEnvironmentVariables, ["API_TOKEN", "OPTIONAL", "REAL"]);
  assert.deepEqual(analysis.todos, [
    { line: 6, text: "FIXME: a real line comment" },
    { line: 8, text: "TODO: a real block comment" },
  ]);
});

test("an incomplete multiline declaration preserves verified prefix facts without promoting its locals", () => {
  const project = analyzer.analyzeProject([
    file("src/incomplete.ts", "typescript", [
      'import { ready } from "./ready";',
      '/** A complete public constant. */',
      'export const COMPLETE = ready;',
      'export function unfinished(',
      '  value: string,',
      ') {',
      '  const localOnly = "do not promote";',
      '  return value +',
    ].join("\n")),
    file("src/ready.ts", "typescript", 'export const ready = true;'),
  ]);
  const incomplete = project.files[0];
  assert.deepEqual(incomplete.imports, [{
    source: "./ready", line: 1, symbols: ["ready"], resolvedPath: "src/ready.ts",
  }]);
  assert.deepEqual(incomplete.symbols.map((item) => item.name), ["COMPLETE"]);
  assert.equal(incomplete.symbols[0].line, 3);
  assert.equal(incomplete.symbols[0].description?.text, "A complete public constant.");
  assert.equal(project.files[1].symbols[0].name, "ready");
});

test("an unrecoverable first statement cannot invent imports, exports, or comment facts", () => {
  const analysis = analyzer.analyzeFile(file("src/broken.ts", "typescript", [
    'const broken = `',
    'export const fake = process.env.NOT_A_REFERENCE;',
    'import("./not-an-import");',
    '// TODO: still inside the unterminated template',
  ].join("\n")));
  assert.deepEqual(analysis.imports, []);
  assert.deepEqual(analysis.symbols, []);
  assert.deepEqual(analysis.todos, []);
  assert.deepEqual(analysis.referencedEnvironmentVariables, []);
});

test("portable parser supports standard export decorators and legacy parameter decorators", () => {
  const standard = analyzer.analyzeFile(file("src/standard.ts", "typescript",
    'export @decorate class Service { run() {} }'));
  assert.deepEqual(standard.symbols.map((item) => [item.name, item.kind, item.exported]), [
    ["Service", "class", true], ["run", "method", false],
  ]);
  assert.equal(standard.symbols[0].signature, "export @decorate class Service");
  const legacy = analyzer.analyzeFile(file("src/legacy.ts", "typescript",
    '@decorate export class Legacy { constructor(@inject value: string) {} }'));
  assert.deepEqual(legacy.symbols.map((item) => [item.name, item.kind, item.exported]), [
    ["Legacy", "class", true], ["constructor", "method", false],
  ]);
  assert.equal(legacy.symbols[1].signature, "constructor(@inject value: string)");
});

test("portable parser keeps TypeScript deferred imports as dependency evidence", () => {
  const analysis = analyzer.analyzeFile(file("src/deferred.mts", "typescript", [
    'import defer * as heavy from "./heavy.js";',
    'export function load() { return heavy.run(); }',
  ].join("\n")));
  assert.deepEqual(analysis.imports, [{ source: "./heavy.js", line: 1, symbols: ["heavy"] }]);
  assert.equal(analysis.symbols[0].name, "load");
});

test("direct Unicode environment identifiers remain source facts", () => {
  const analysis = analyzer.analyzeFile(file("src/unicode-env.ts", "typescript", [
    'const first = process.env.ENV_é;',
    'const second = process.env.变量;',
    'const third = import.meta.env.VITE_é;',
    'const invalidKey = process.env["not-a-variable"];',
  ].join("\n")));
  assert.deepEqual(analysis.referencedEnvironmentVariables,
    ["ENV_é", "变量", "VITE_é"].sort((a, b) => a.localeCompare(b)));
});
