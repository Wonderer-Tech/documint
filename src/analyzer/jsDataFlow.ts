// Static, scope-aware value dependencies. Source literals are deliberately
// masked; no values are evaluated and no runtime ordering is inferred.
import { relativeModulePath } from "./jsModuleResolution";
import type * as t from "@babel/types";
import type { CallGraph, CallFunction, CallResultKind, DynamicReceiverKind, ProducedReceiverKind, UnresolvedCallReason } from "./jsCallGraph";

export type DataKind = "binding" | "parameter" | "expression" | "argument" | "result" | "return";
export interface DataNode {
  id: string; owner: string; label: string; path: string; line: number; kind: DataKind;
}
export interface DataSite { path: string; line: number; column: number }
export interface DataEdge { from: string; to: string; label: string; site: DataSite }
export type CallRange = [start: number, end: number];
interface DataCall { caller: string; site: DataSite; range?: CallRange; args: (string | undefined)[]; result: string }
interface DataSignature { owner: string; parameters: string[][]; rest?: number; returns: string[]; generator: boolean; async: boolean }
type DataExport = string | { source: string; name: string };
interface DataImport { source: string; name: string; local: string; site: DataSite }
export interface DataFacts { path: string; imports: DataImport[]; exports: { name: string; target?: DataExport }[]; stars: string[]; nodes: DataNode[]; edges: DataEdge[]; calls: DataCall[]; signatures: DataSignature[] }
export interface RecognizedCallSite extends DataSite { target: string }
export type RecognizedCallSummary = { target: string; count: number; example: DataSite };
export interface DataGraph { nodes: DataNode[]; edges: DataEdge[]; functions: CallFunction[]; unresolvedCalls: number; unresolvedCallBreakdown?: Record<UnresolvedCallReason, number>; dynamicReceiverBreakdown?: Record<DynamicReceiverKind, number>; producedReceiverBreakdown?: Record<ProducedReceiverKind, number>; callResultBreakdown?: Record<CallResultKind, number>; mongoCalls?: RecognizedCallSummary[]; stringCalls?: RecognizedCallSummary[]; unresolvedStringMethods?: Record<string, number>; arrayCalls?: RecognizedCallSummary[]; unresolvedArrayMethods?: Record<string, number>; runtimeCalls?: RecognizedCallSummary[]; unresolvedOtherMethods?: Record<string, number> }

export function callSiteKey(caller: string, line: number, column: number, range?: CallRange): string {
  return JSON.stringify(range ? [caller, "range", ...range] : [caller, line, column]);
}

export function callRange(node: t.Node): CallRange | undefined {
  return typeof node.start === "number" && typeof node.end === "number" ? [node.start, node.end] : undefined;
}

// Scope is the exact lexical scope from jsCallGraph, not a second parser or
// an independent name matcher. Collection is deferred until declarations exist.
export class DataCollector<S> {
  private nodes = new Map<string, DataNode>();
  private edges = new Map<string, DataEdge>();
  private calls = new Map<string, DataCall>();
  private signatures = new Map<string, DataSignature>();
  private imports: DataImport[] = [];
  private exports: DataFacts["exports"] = [];
  private work: (() => void)[] = [];
  constructor(private path: string, private binding: (scope: S, name: string) => string | undefined) {}

  private site(node: t.Node): DataSite {
    return { path: this.path, line: node.loc?.start.line ?? 1, column: (node.loc?.start.column ?? 0) + 1 };
  }
  private node(node: t.Node, owner: string, kind: DataKind, label: string, suffix = ""): string {
    const id = JSON.stringify([this.path, node.start, node.end, kind, suffix]);
    if (!this.nodes.has(id)) this.nodes.set(id, { id, owner, kind, label, path: this.path, line: this.site(node).line });
    return id;
  }
  declaration(node: t.Node, owner: string, name: string, kind: "binding" | "parameter"): string {
    return this.node(node, owner, kind, name, name);
  }
  private connect(from: string | undefined, to: string | undefined, label: string, node: t.Node) {
    if (!from || !to || from === to) return;
    const site = this.site(node);
    const key = JSON.stringify([from, to, label, site.line, site.column]);
    this.edges.set(key, { from, to, label, site });
  }
  importValue(source: string, name: string, local: string, node: t.Node) {
    this.imports.push({ source, name, local, site: this.site(node) });
  }
  exportValue(name: string, target?: DataExport) { this.exports.push({ name, target }); }
  exportDefault(expr: t.Node, scope: S, owner: string, node: t.Node) {
    const target = this.node(node, owner, "binding", "Default export");
    this.assign(expr, scope, owner, [target], node, "export value");
    this.exportValue("default", target);
  }
  signature(owner: string, parameters: string[][], rest: number | undefined, generator: boolean, async: boolean) {
    this.signatures.set(owner, { owner, parameters, rest, returns: [], generator, async });
  }
  assign(expr: t.Node, scope: S, owner: string, targets: string[], node: t.Node, label: string) {
    if (targets.length) this.work.push(() => {
      const source = this.expression(expr, scope, owner);
      for (const target of targets) this.connect(source, target, label, node);
    });
  }
  assignment(left: t.Identifier, right: t.Node, scope: S, owner: string, node: t.Node, operator: string) {
    this.work.push(() => {
      const target = this.binding(scope, left.name);
      const source = this.expression(right, scope, owner);
      if (operator === "=") this.connect(source, target, "assign", node);
      else {
        const value = this.node(node, owner, "expression", "Compound assignment");
        this.connect(target, value, "previous value", node);
        this.connect(source, value, "operand", node);
        this.connect(value, target, "assign", node);
      }
    });
  }
  returned(expr: t.Node, scope: S, owner: string, node: t.Node) {
    this.work.push(() => {
      const signature = this.signatures.get(owner);
      if (!signature) return;
      const target = this.node(node, owner, "return", "Return value");
      this.connect(this.expression(expr, scope, owner), target, "return", node);
      signature.returns.push(target);
    });
  }
  call(node: t.CallExpression | t.OptionalCallExpression, scope: S, owner: string) {
    this.work.push(() => { this.expression(node, scope, owner); });
  }

  securityAnchor(node:t.Node,scope:S,owner:string):string { return this.expression(node,scope,owner); }
  securityTransform(input:t.Node,call:t.CallExpression|t.OptionalCallExpression,scope:S,owner:string){
    this.connect(this.expression(input,scope,owner),this.expression(call,scope,owner),"recognized value transformation",call);
  }

  private expression(node: t.Node, scope: S, owner: string): string {
    switch (node.type) {
      case "TSAsExpression": case "TSSatisfiesExpression": case "TSNonNullExpression":
      case "TSTypeAssertion": case "TSInstantiationExpression": case "ParenthesizedExpression":
        return this.expression(node.expression, scope, owner);
      case "Identifier":
        return this.binding(scope, node.name) ?? this.node(node, owner, "expression", "Unresolved: " + node.name);
      case "CallExpression": case "OptionalCallExpression": {
        const result = this.node(node, owner, "result", "Call result");
        if (this.calls.has(result)) return result;
        const site = this.site(node);
        const call: DataCall = { caller: owner, site, range: callRange(node), args: [], result };
        this.calls.set(result, call);
        let uncertain = false;
        for (const [i, arg] of node.arguments.entries()) {
          if (arg.type === "SpreadElement") uncertain = true;
          const slot = this.node(arg, owner, "argument", "Argument " + (i + 1) + (uncertain ? " (spread/unknown position)" : ""), String(i));
          if (arg.type !== "ArgumentPlaceholder") this.connect(
            this.expression(arg.type === "SpreadElement" ? arg.argument : arg, scope, owner), slot, "argument value", arg);
          call.args.push(uncertain || arg.type === "ArgumentPlaceholder" ? undefined : slot);
        }
        return result;
      }
      case "StringLiteral": case "NumericLiteral": case "BooleanLiteral": case "BigIntLiteral":
      case "NullLiteral": case "RegExpLiteral":
        return this.node(node, owner, "expression", "Literal (" + node.type.replace("Literal", "").toLowerCase() + ")");
      case "AssignmentExpression": {
        // The expression's result is the RHS only for simple assignment.
        if (node.operator === "=") return this.expression(node.right, scope, owner);
        return this.node(node, owner, "expression", "Compound assignment");
      }
    }
    const label = node.type === "AwaitExpression" ? "Await value" :
      node.type === "MemberExpression" || node.type === "OptionalMemberExpression" ? "Property read" :
      node.type === "BinaryExpression" || node.type === "LogicalExpression" || node.type === "UnaryExpression" ? "Operation (" + node.operator + ")" :
      node.type === "ConditionalExpression" ? "Conditional value" :
      node.type === "ArrayExpression" ? "Array value" : node.type === "ObjectExpression" ? "Object value" :
      node.type === "TemplateLiteral" ? "Template value" : "Opaque " + node.type;
    const result = this.node(node, owner, "expression", label);
    const add = (child: t.Node, relation = "depends on") => this.connect(this.expression(child, scope, owner), result, relation, node);
    switch (node.type) {
      case "AwaitExpression": add(node.argument, "await"); break;
      case "MemberExpression": case "OptionalMemberExpression":
        add(node.object, "object"); if (node.computed) add(node.property, "key"); break;
      case "BinaryExpression": case "LogicalExpression": add(node.left, "operand"); add(node.right, "operand"); break;
      case "UnaryExpression": add(node.argument, "operand"); break;
      case "ConditionalExpression": add(node.consequent, "possible value"); add(node.alternate, "possible value"); break;
      case "ArrayExpression":
        for (const element of node.elements) if (element) add(element.type === "SpreadElement" ? element.argument : element, "element");
        break;
      case "ObjectExpression":
        for (const prop of node.properties) {
          if (prop.type === "SpreadElement") add(prop.argument, "spread");
          else if (prop.type === "ObjectProperty") add(prop.value, "property value");
        }
        break;
      case "TemplateLiteral": for (const expr of node.expressions) add(expr, "interpolation"); break;
      case "SequenceExpression": { const last = node.expressions[node.expressions.length - 1]; if (last) add(last, "last value"); break; }
      default: break;
    }
    return result;
  }
  finish(unsafe: boolean, stars: string[]): DataFacts | undefined {
    if (unsafe) return undefined;
    for (const task of this.work) task();
    return { path: this.path, imports: this.imports, exports: this.exports, stars, nodes: [...this.nodes.values()], edges: [...this.edges.values()],
      calls: [...this.calls.values()], signatures: [...this.signatures.values()] };
  }
}

// Exact call-site identity from the existing scope-aware resolver. A return
// from a generator is not the generator object produced by invoking it.
export function resolveDataGraph(facts: DataFacts[], graph: CallGraph, paths: string[], aliases?:Record<string,string>): DataGraph {
  const nodes = facts.flatMap(f => f.nodes);
  const edges = facts.flatMap(f => f.edges);
  const normalize = (path: string) => path.replace(/\\/g, "/");
  const workspacePaths = new Set(paths.map(normalize));
  const files = new Map(facts.map(f => [normalize(f.path), f]));
  const parsedPaths = new Set(files.keys());
  const explicit = new Map([...files].map(([path, f]) => [path, new Map(f.exports.map(e => [e.name, e.target]))]));
  // Unknown vs absent matters: don't use a star export when another branch
  // might also export that name. Same conservative ambiguity policy as calls.
  type Result = string | null | undefined;
  const cache = new Map<string, Result>();
  function exported(path: string, name: string, seen: Set<string>, budget: { remaining: number }): Result {
    const key = JSON.stringify([path, name]);
    if (seen.has(key) || seen.size >= 128 || --budget.remaining < 0) return undefined;
    const file = files.get(path);
    if (!file) return undefined;
    const named = explicit.get(path)!;
    seen.add(key);
    const resolve = (source: string, imported: string): Result => {
      const target = relativeModulePath(path, source, workspacePaths, parsedPaths, aliases);
      return target ? exported(target, imported, seen, budget) : undefined;
    };
    try {
      if (named.has(name)) {
        const target = named.get(name);
        return typeof target === "string" ? target : target ? resolve(target.source, target.name) ?? undefined : undefined;
      }
      if (name === "default") return null;
      let result: Result = null;
      for (const source of file.stars) {
        const candidate = resolve(source, name);
        if (candidate === undefined || (candidate !== null && result !== null)) return undefined;
        if (candidate !== null) result = candidate;
      }
      return result;
    } finally { seen.delete(key); }
  }
  for (const fact of facts) for (const value of fact.imports) {
    const target = relativeModulePath(normalize(fact.path), value.source, workspacePaths, parsedPaths, aliases);
    if (!target) continue;
    const key = JSON.stringify([target, value.name]);
    if (!cache.has(key)) cache.set(key, exported(target, value.name, new Set(), { remaining: 2048 }));
    const from = cache.get(key);
    if (from && from !== value.local) edges.push({ from, to: value.local, label: "import value", site: value.site });
  }
  const signatures = new Map(facts.flatMap(f => f.signatures).map(s => [s.owner, s]));
  const calls = new Map<string, { target: string; dispatch?: boolean; scheduled?: boolean }>();
  for (const edge of graph.edges) for (const site of edge.sites)
    calls.set(callSiteKey(edge.from, site.line, site.column, site.range), { target: edge.to, dispatch: site.dispatch, scheduled: site.scheduled });
  let unresolvedCalls = 0;
  const unresolvedCallBreakdown: Record<UnresolvedCallReason, number> = {
    externalImport: 0, dynamicReceiver: 0, localBinding: 0, ambiguousSite: 0, missingSignature: 0,
  };
  const dynamicReceiverBreakdown: Record<DynamicReceiverKind, number> = {
    runtime: 0, imported: 0, produced: 0, property: 0, literal: 0, unknown: 0,
  };
  const producedReceiverBreakdown: Record<ProducedReceiverKind, number> = {
    call: 0, constructor: 0, awaited: 0, dynamicImport: 0,
  };
  const callResultBreakdown: Record<CallResultKind, number> = {
    arrayNamed: 0, stringNamed: 0, cursorNamed: 0, other: 0,
  };
  const mongoCalls = new Map<string, RecognizedCallSummary>();
  const stringCalls = new Map<string, RecognizedCallSummary>();
  const arrayCalls = new Map<string, RecognizedCallSummary>();
  const runtimeCalls = new Map<string, RecognizedCallSummary>();
  const unresolvedOtherMethods: Record<string, number> = Object.create(null);
  const unresolvedArrayMethods: Record<string, number> = Object.create(null);
  const unresolvedStringMethods: Record<string, number> = Object.create(null);
  function retainCall(summary: Map<string, RecognizedCallSummary>, { target, path, line, column }: RecognizedCallSite) {
    const existing = summary.get(target);
    if (existing) existing.count++;
    else summary.set(target, { target, count: 1, example: { path, line, column } });
  }
  // Keep the ambiguity guard for parser facts without a usable source range.
  const occurrences = new Map<string, number>();
  for (const fact of facts) for (const call of fact.calls) {
    const key = callSiteKey(call.caller, call.site.line, call.site.column, call.range);
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }
  for (const fact of facts) for (const call of fact.calls) {
    const key = callSiteKey(call.caller, call.site.line, call.site.column, call.range);
    const target = occurrences.get(key) === 1 ? calls.get(key) : undefined;
    if (target?.scheduled) continue;
    const mongo = occurrences.get(key) === 1 ? graph.mongoCallSites?.[key] : undefined;
    if (mongo) {
      retainCall(mongoCalls, mongo);
      continue;
    }
    const text = occurrences.get(key) === 1 ? graph.stringCallSites?.[key] : undefined;
    if (text) {
      retainCall(stringCalls, text);
      continue;
    }
    const array = occurrences.get(key) === 1 ? graph.arrayCallSites?.[key] : undefined;
    if (array) {
      retainCall(arrayCalls, array);
      continue;
    }
    const runtime = occurrences.get(key) === 1 ? graph.runtimeCallSites?.[key] : undefined;
    if (runtime) {
      retainCall(runtimeCalls, runtime);
      continue;
    }
    const signature = target && signatures.get(target.target);
    if (!signature) {
      unresolvedCalls++;
      const reason = occurrences.get(key) !== 1 ? "ambiguousSite"
        : target ? "missingSignature" : graph.unresolvedSites?.[key] ?? "localBinding";
      unresolvedCallBreakdown[reason]++;
      if (reason === "dynamicReceiver") {
        const origin = graph.dynamicReceiverSites?.[key] ?? "unknown";
        if (origin === "call" || origin === "constructor" || origin === "awaited" || origin === "dynamicImport") {
          producedReceiverBreakdown[origin]++;
          if (origin === "call") {
            callResultBreakdown[graph.callResultSites?.[key] ?? "other"]++;
            const name = graph.unresolvedStringSites?.[key];
            if (name) unresolvedStringMethods[name] = (unresolvedStringMethods[name] ?? 0) + 1;
            const arrayMethod = graph.unresolvedArraySites?.[key];
            if (arrayMethod) unresolvedArrayMethods[arrayMethod] = (unresolvedArrayMethods[arrayMethod] ?? 0) + 1;
            const otherMethod = graph.unresolvedOtherSites?.[key];
            if (otherMethod) unresolvedOtherMethods[otherMethod] = (unresolvedOtherMethods[otherMethod] ?? 0) + 1;
          }
          dynamicReceiverBreakdown.produced++;
        } else dynamicReceiverBreakdown[origin]++;
      }
      continue;
    }
    for (const [i, arg] of call.args.entries()) {
      if (!arg) continue;
      const parameterIndex = i + (target?.dispatch ? 1 : 0);
      const index = signature.rest !== undefined && parameterIndex >= signature.rest ? signature.rest : parameterIndex;
      for (const param of signature.parameters[index] ?? []) edges.push({
        from: arg, to: param, label: "argument " + (i + 1) + ((signature.parameters[index]?.length ?? 0) > 1 ? " (aggregate)" : ""), site: call.site,
      });
    }
    if (!signature.generator && !target?.dispatch) for (const value of signature.returns) edges.push({
      from: value, to: call.result, label: signature.async ? "promised value" : "result", site: call.site,
    });
  }
  return { nodes, edges, functions: graph.functions, unresolvedCalls, unresolvedCallBreakdown, dynamicReceiverBreakdown, producedReceiverBreakdown, callResultBreakdown,
    mongoCalls: [...mongoCalls.values()].sort((a, b) => a.target.localeCompare(b.target)),
    stringCalls: [...stringCalls.values()].sort((a, b) => a.target.localeCompare(b.target)), unresolvedStringMethods,
    arrayCalls: [...arrayCalls.values()].sort((a, b) => a.target.localeCompare(b.target)), unresolvedArrayMethods,
    runtimeCalls: [...runtimeCalls.values()].sort((a, b) => a.target.localeCompare(b.target)), unresolvedOtherMethods };
}
