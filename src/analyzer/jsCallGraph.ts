import { DataCollector, type DataFacts } from "./jsDataFlow";
import { relativeModulePath } from "./jsModuleResolution";
import { VISITOR_KEYS } from "@babel/types";
import type * as t from "@babel/types";
import type { ProjectAnalysis } from "./sourceAnalyzer";

export interface CallFunction { id: string; name: string; path: string; line: number }
type Reference = { id: string } | { source: string; name: string };
type Value = Reference | { namespace: string };
export interface CallFacts {
  functions: CallFunction[];
  calls: { caller: string; target?: Reference; line: number; column: number }[];
  exports: { name: string; target?: Reference }[];
  stars: string[];
  data?: DataFacts;
}
export interface CallGraph {
  functions: CallFunction[];
  edges: { from: string; to: string; sites: { line: number; column: number }[] }[];
  unresolved: number;
}

interface Binding { data?: string; value?: Value; alias?: { node: t.Node; scope: Scope }; written?: boolean; ambient?: boolean }
interface Scope { parent?: Scope; bindings: Map<string, Binding>; variable?: boolean }
const scopeOf = (parent?: Scope, variable = false): Scope => ({ parent, bindings: new Map(), variable });
const lineOf = (node: t.Node) => node.loc?.start.line ?? 1;
const nameOf = (node: t.Identifier | t.StringLiteral) => node.type === "Identifier" ? node.name : node.value;

function lookup(scope: Scope | undefined, name: string): Binding | undefined {
  while (scope) {
    const binding = scope.bindings.get(name);
    if (binding) return binding;
    scope = scope.parent;
  }
}
function bind(scope: Scope, name: string, binding: Binding = {}) {
  // Invalid duplicate declarations and var/function redeclarations are not
  // assigned a guessed target.
  const previous = scope.bindings.get(name);
  if (previous?.ambient && binding.value && !previous.written) scope.bindings.set(name, binding);
  else if (previous) previous.written = true;
  else scope.bindings.set(name, binding);
}
function patternNames(node: t.Node | null | undefined): string[] {
  if (!node) return [];
  switch (node.type) {
    case "Identifier": return [node.name];
    case "RestElement": return patternNames(node.argument);
    case "AssignmentPattern": return patternNames(node.left);
    case "ArrayPattern": return node.elements.flatMap(patternNames);
    case "ObjectPattern": return node.properties.flatMap(p =>
      patternNames(p.type === "RestElement" ? p.argument : p.value));
    case "TSParameterProperty": return patternNames(node.parameter);
    case "TSAsExpression": case "TSNonNullExpression": case "TSTypeAssertion":
      return patternNames(node.expression);
    default: return [];
  }
}
function unwrap(node: t.Node): t.Node {
  while (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression" || node.type === "TSTypeAssertion" ||
    node.type === "TSInstantiationExpression" || node.type === "ParenthesizedExpression") node = node.expression;
  return node;
}
function isFunction(node: t.Node): node is t.Function {
  return ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression",
    "ObjectMethod", "ClassMethod", "ClassPrivateMethod"].includes(node.type);
}
function children(node: t.Node): t.Node[] {
  return (VISITOR_KEYS[node.type] ?? []).flatMap(key => {
    const value = (node as unknown as Record<string, unknown>)[key];
    return (Array.isArray(value) ? value : [value]).filter((v): v is t.Node =>
      !!v && typeof v === "object" && "type" in v);
  });
}

// Two passes over one existing Babel tree: collect lexical bindings first,
// then resolve calls. Calls through unknown/mutable values never use name matching.
export function collectCallFacts(program: t.Program, path: string): CallFacts {
  const root = scopeOf(undefined, true);
  const data = new DataCollector<Scope>(path, (scope, name) => lookup(scope, name)?.data);
  const functions: CallFunction[] = [];
  const ids = new Map<t.Node, string>();
  const pending: { caller: string; node: t.CallExpression | t.OptionalCallExpression; scope: Scope }[] = [];
  const writes: { name: string; scope: Scope }[] = [];
  const stars: string[] = [];
  const moduleId = path + ":module";
  functions.push({ id: moduleId, name: "(module)", path, line: 1 });
  let unsafe = false;
  const sloppyScript = program.sourceType === "script" &&
    !program.directives.some(d => d.value.value === "use strict");
  function functionId(node: t.Node, parent?: t.Node): string {
    const existing = ids.get(node);
    if (existing) return existing;
    const id = path + ":" + node.start;
    const direct = "id" in node && node.id?.type === "Identifier" ? node.id.name : undefined;
    const variable = parent?.type === "VariableDeclarator" && parent.id.type === "Identifier" ? parent.id.name : undefined;
    const method = "key" in node && "computed" in node && !node.computed &&
      node.key?.type === "Identifier" ? node.key.name : undefined;
    functions.push({ id, name: variable ?? direct ?? method ?? (parent?.type === "ExportDefaultDeclaration" ? "default" : "(anonymous)"), path, line: lineOf(node) });
    ids.set(node, id);
    return id;
  }
  function visit(node: t.Node, scope: Scope, caller: string, parent?: t.Node): void {
    if (isFunction(node)) {
      const id = functionId(node, parent);
      if (node.type === "FunctionDeclaration" && node.id) {
        bind(scope, node.id.name, { value: { id } });
        if (sloppyScript && !scope.variable) {
          // Annex B block-level declarations can replace an outer var binding.
          // Never claim a particular conditional outer implementation.
          let outer = scope;
          while (!outer.variable && outer.parent) outer = outer.parent;
          bind(outer, node.id.name);
        }
      }
      // Named function expressions have a separate self-name environment.
      const self = scopeOf(scope);
      if (node.type === "FunctionExpression" && node.id) bind(self, node.id.name, { value: { id } });
      const parameters = scopeOf(self);
      const slots: string[][] = [];
      let rest: number | undefined;
      for (const param of node.params) {
        if (param.type === "Identifier" && param.name === "this") continue;
        const names = patternNames(param);
        const targets = names.map(name => {
          const target = data.declaration(param, id, name, "parameter");
          bind(parameters, name, { data: target });
          return target;
        });
        if (param.type === "RestElement") rest = slots.length;
        slots.push(targets);
        if (param.type === "AssignmentPattern") data.assign(param.right, parameters, id, targets, param, "default value");
      }
      data.signature(id, slots, rest, !!node.generator, !!node.async);
      for (const param of node.params) visit(param, parameters, id, node);
      // Body var bindings must not shadow default parameter initializers.
      const body = scopeOf(parameters, true);
      if (node.body.type === "BlockStatement") {
        for (const statement of node.body.body) visit(statement, body, id, node.body);
      } else {
        data.returned(node.body, body, id, node.body);
        visit(node.body, body, id, node);
      }
      if ("computed" in node && node.computed && "key" in node) visit(node.key, scope, caller, node);
      if ("decorators" in node) for (const decorator of node.decorators ?? []) visit(decorator, scope, caller, node);
      return;
    }
    if (node.type === "ImportDeclaration") {
      if (node.importKind === "type" || node.importKind === "typeof") return;
      for (const spec of node.specifiers) {
        if (spec.type === "ImportSpecifier" && (spec.importKind === "type" || spec.importKind === "typeof")) continue;
        const source = node.source.value;
        const imported = spec.type === "ImportNamespaceSpecifier" ? undefined :
          spec.type === "ImportDefaultSpecifier" ? "default" : nameOf(spec.imported);
        const dataId = data.declaration(spec.local, caller, spec.local.name, "binding");
        bind(scope, spec.local.name, { data: dataId, value: imported === undefined ? { namespace: source } : { source, name: imported } });
        if (imported !== undefined) data.importValue(source, imported, dataId, spec);
      }
      return;
    }
    if (node.type === "VariableDeclaration") {
      let target = scope;
      if (node.kind === "var") while (!target.variable && target.parent) target = target.parent;
      for (const decl of node.declarations) {
        const init = decl.init && unwrap(decl.init);
        const dataTargets: string[] = [];
        for (const name of patternNames(decl.id)) {
          const dataId = target.bindings.get(name)?.data ?? data.declaration(decl.id, caller, name, "binding");
          const binding: Binding = { data: dataId };
          if (node.kind === "const" && decl.id.type === "Identifier" && init) {
            if (isFunction(init)) binding.value = { id: functionId(init, decl) };
            else binding.alias = { node: init, scope };
          }
          bind(target, name, binding);
          const actual = target.bindings.get(name)?.data;
          if (actual) dataTargets.push(actual);
        }
        if (decl.init) data.assign(decl.init, scope, caller, dataTargets, decl,
          decl.id.type === "Identifier" ? "initialize" : "destructure (aggregate)");
      }
    }
    if (node.type === "ClassProperty" || node.type === "ClassPrivateProperty" || node.type === "ClassAccessorProperty") {
      if ("computed" in node && node.computed) visit(node.key, scope, caller, node);
      for (const decorator of node.decorators ?? []) visit(decorator, scope, caller, node);
      // Instance initializers execute on construction, not in the enclosing
      // function. Give them their own source-level caller identity.
      if (node.value) {
        const owner = node.static ? caller : functionId(node);
        visit(node.value, scope, owner, node);
      }
      return;
    }
    if (node.type === "ClassDeclaration" && node.id) bind(scope, node.id.name);
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      scope = scopeOf(scope);
      if (node.id) bind(scope, node.id.name);
    }
    if (node.type === "TSImportEqualsDeclaration" && node.importKind !== "type") bind(scope, node.id.name);
    if (node.type === "TSEnumDeclaration") bind(scope, node.id.name);
    if (node.type === "TSModuleDeclaration" && node.id.type === "Identifier") bind(scope, node.id.name);
    if (node.type === "TSDeclareFunction" && node.id && !scope.bindings.has(node.id.name))
      bind(scope, node.id.name, { ambient: true });
    if (node.type === "SwitchStatement") {
      // The discriminant is evaluated before the case lexical environment.
      visit(node.discriminant, scope, caller, node);
      const cases = scopeOf(scope);
      for (const branch of node.cases) visit(branch, cases, caller, node);
      return;
    }
    if (node.type.startsWith("TS") && !["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression",
      "TSTypeAssertion", "TSInstantiationExpression", "TSParameterProperty", "TSExportAssignment"].includes(node.type)) return;
    if (node.type === "BlockStatement" || node.type === "CatchClause" ||
        node.type === "ForStatement" || node.type === "ForInStatement" || node.type === "ForOfStatement" ||
        node.type === "StaticBlock") scope = scopeOf(scope, node.type === "StaticBlock");
    if (node.type === "CatchClause") for (const name of patternNames(node.param))
      bind(scope, name, { data: data.declaration(node.param!, caller, name, "binding") });
    if (node.type === "AssignmentExpression" && unwrap(node.left).type === "Identifier")
      data.assignment(unwrap(node.left) as t.Identifier, node.right, scope, caller, node, node.operator);
    if (node.type === "ReturnStatement" && node.argument) data.returned(node.argument, scope, caller, node);
    if (node.type === "AssignmentExpression" || node.type === "UpdateExpression" ||
        node.type === "ForInStatement" || node.type === "ForOfStatement") {
      const target = node.type === "UpdateExpression" ? node.argument : node.left;
      for (const name of patternNames(target)) writes.push({ name, scope });
    }
    if (node.type === "WithStatement") unsafe = true;
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      if (node.callee.type === "Identifier" && node.callee.name === "eval") unsafe = true;
      pending.push({ caller, node, scope });
      data.call(node, scope, caller);
    }
    for (const child of children(node)) visit(child, scope, caller, node);
  }
  visit(program, root, moduleId);
  for (const write of writes) {
    const binding = lookup(write.scope, write.name);
    if (binding) binding.written = true;
  }
  function value(node: t.Node, scope: Scope, seen = new Set<Binding>()): Value | undefined {
    node = unwrap(node);
    if (isFunction(node)) {
      const id = ids.get(node);
      return id ? { id } : undefined;
    }
    if (node.type === "Identifier") {
      const binding = lookup(scope, node.name);
      if (!binding || binding.written || seen.has(binding) || seen.size >= 128) return;
      if (binding.value) return binding.value;
      if (binding.alias) {
        seen.add(binding);
        return value(binding.alias.node, binding.alias.scope, seen);
      }
    }
    if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
      const object = value(node.object, scope, seen);
      const name = !node.computed && node.property.type === "Identifier" ? node.property.name :
        node.computed && node.property.type === "StringLiteral" ? node.property.value : undefined;
      if (object && "namespace" in object && name !== undefined) return { source: object.namespace, name };
    }
    return undefined;
  }
  const reference = (node: t.Node, scope: Scope): Reference | undefined => {
    const target = unsafe ? undefined : value(node, scope);
    return target && !("namespace" in target) ? target : undefined;
  };
  const exports: CallFacts["exports"] = [];
  for (const statement of program.body) {
    if (statement.type === "ExportDefaultDeclaration") {
      const decl = statement.declaration;
      // Named default declarations can be rebound; anonymous defaults cannot.
      const target = decl.type === "FunctionDeclaration" && decl.id ? reference(decl.id, root) : reference(decl, root);
      exports.push({ name: "default", target });
      if (decl.type !== "FunctionDeclaration" && decl.type !== "ClassDeclaration" && decl.type !== "TSDeclareFunction")
        data.exportDefault(decl, root, moduleId, statement);
      else data.exportValue("default");
    } else if (statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type") {
      const decl = statement.declaration;
      if (decl?.type === "FunctionDeclaration" && decl.id) {
        exports.push({ name: decl.id.name, target: reference(decl.id, root) });
        data.exportValue(decl.id.name);
      } else if (decl?.type === "VariableDeclaration") {
        for (const binding of decl.declarations) for (const name of patternNames(binding.id)) {
          exports.push({ name, target: reference({ type: "Identifier", name }, root) });
          data.exportValue(name, lookup(root, name)?.data);
        }
      } else if (decl && "id" in decl && decl.id?.type === "Identifier") {
        exports.push({ name: decl.id.name });
        data.exportValue(decl.id.name);
      }
      for (const spec of statement.specifiers) {
        if (spec.type === "ExportSpecifier" && spec.exportKind !== "type") {
          exports.push({ name: nameOf(spec.exported), target: statement.source ?
            { source: statement.source.value, name: nameOf(spec.local) } : reference(spec.local, root) });
          data.exportValue(nameOf(spec.exported), statement.source ? { source: statement.source.value, name: nameOf(spec.local) } :
            spec.local.type === "Identifier" ? lookup(root, spec.local.name)?.data : undefined);
        } else if (spec.type === "ExportNamespaceSpecifier") {
          exports.push({ name: nameOf(spec.exported) }); data.exportValue(nameOf(spec.exported));
        }
      }
    } else if (statement.type === "ExportAllDeclaration" && statement.exportKind !== "type") stars.push(statement.source.value);
  }
  return { functions, exports, stars, data: data.finish(unsafe, stars), calls: pending.map(({ caller, node, scope }) =>
    ({ caller, target: reference(node.callee, scope), line: lineOf(node), column: (node.loc?.start.column ?? 0) + 1 })) };
}

const normalize = (path: string) => path.replace(/\\/g, "/");

export function resolveCallGraph(project: ProjectAnalysis): CallGraph {
  const files = new Map(project.files.filter(f => f.callFacts).map(f => [normalize(f.path), f]));
  const functions = [...files.values()].flatMap(f => f.callFacts!.functions);
  const ids = new Set(functions.map(f => f.id));
  // Relative ESM specifiers only. Reuse exact project paths, support TS's
  // emitted-extension convention, and refuse ambiguous extensionless paths.
  // Do not change the existing import graph or infer tsconfig/package aliases.
  const workspacePaths = new Set(project.files.map(f => normalize(f.path)));
  const parsedPaths = new Set(files.keys());
  const imports = new Map([...files].map(([path, f]) => [path, new Map(f.imports.map(i =>
    [i.source, relativeModulePath(path, i.source, workspacePaths, parsedPaths)]))]));
  const named = new Map([...files].map(([path, f]) => [path, new Map(f.callFacts!.exports.map(e => [e.name, e.target]))]));
  // undefined = unknown (including external/ambiguous), null = absent export.
  type Result = string | null | undefined;
  const resolvedExports = new Map<string, Result>();
  function resolve(path: string, ref: Reference | undefined, seen: Set<string>, budget: { remaining: number }): Result {
    if (!ref) return undefined;
    if ("id" in ref) return ids.has(ref.id) ? ref.id : undefined;
    const target = imports.get(path)?.get(ref.source);
    return target ? exported(target, ref.name, seen, budget) : undefined;
  }
  function exported(path: string, name: string, seen: Set<string>, budget: { remaining: number }): Result {
    const key = JSON.stringify([path, name]);
    if (seen.has(key) || seen.size >= 128 || --budget.remaining < 0) return undefined;
    const file = files.get(path);
    if (!file) return undefined;
    seen.add(key);
    try {
      const explicit = named.get(path)!;
      if (explicit.has(name)) return resolve(path, explicit.get(name), seen, budget) ?? undefined;
      if (name === "default") return null;
      let result: Result = null;
      for (const source of file.callFacts!.stars) {
        const candidate = resolve(path, { source, name }, seen, budget);
        // Distinct export bindings can alias the same function object. Do not
        // use a matching function ID as evidence that two star exports agree.
        if (candidate === undefined || (candidate !== null && result !== null)) return undefined;
        if (candidate !== null) result = candidate;
      }
      return result;
    } finally { seen.delete(key); }
  }
  const edges = new Map<string, CallGraph["edges"][number]>();
  let unresolved = 0;
  for (const [path, file] of files) for (const call of file.callFacts!.calls) {
    const keyOfTarget = JSON.stringify([path, call.target]);
    if (!resolvedExports.has(keyOfTarget))
      resolvedExports.set(keyOfTarget, resolve(path, call.target, new Set(), { remaining: 2048 }));
    const to = resolvedExports.get(keyOfTarget);
    if (!to) { unresolved++; continue; }
    const key = JSON.stringify([call.caller, to]);
    let edge = edges.get(key);
    if (!edge) { edge = { from: call.caller, to, sites: [] }; edges.set(key, edge); }
    edge.sites.push({ line: call.line, column: call.column });
  }
  return { functions, edges: [...edges.values()], unresolved };
}
