import type * as t from "@babel/types";

export interface FlowNode {
  label: string;
  callId?: string;
  entityId?: string;
  dataId?: string;
  dataKind?: string;
  journeyUnresolved?: number;
  path: string;
  line: number;
  kind: "start" | "action" | "decision" | "end" | "error";
}
export interface FlowEdge { from: number; to: number; label: string; callSites?: { line: number; column: number }[]; dataSite?: { path: string; line: number; column: number } }
export interface Flow {
  structure?: boolean;
  securityId?:string;
  securityPage?:number;
  coveragePath?:string;
  coveragePage?:number;
  comparisonSide?:"before"|"after";
  comparisonPage?:number;
  cycleId?: string;
  cyclePage?: number;
  functionId?: string;
  journeyLimited?: boolean;
  journeyId?: string;
  title: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

// Describe operations structurally. Never copy string literals, comments or
// arbitrary expression source (which can include credentials) into a report.
function describe(n?: t.Node | null, depth = 0): string {
  if (!n || depth > 5) return "…";
  const show = (child: t.Node) => describe(child, depth + 1);
  switch (n.type) {
    case "Identifier": return n.name;
    case "PrivateName": return "#" + n.id.name;
    case "ThisExpression": return "this";
    case "NumericLiteral": case "BooleanLiteral": return String(n.value);
    case "NullLiteral": return "null";
    case "StringLiteral": return "“…”";
    case "MemberExpression": case "OptionalMemberExpression":
      return show(n.object) + (n.computed ? "[…]" : "." + show(n.property));
    case "CallExpression": case "OptionalCallExpression": return show(n.callee) + "()";
    case "NewExpression": return "new " + show(n.callee);
    case "AwaitExpression": return "await " + show(n.argument);
    case "UnaryExpression": return n.operator + show(n.argument);
    case "UpdateExpression": return show(n.argument) + n.operator;
    case "AssignmentExpression": case "LogicalExpression": case "BinaryExpression":
      return show(n.left) + " " + n.operator + " " + show(n.right);
    case "VariableDeclaration": return n.declarations.slice(0, 4).map(d => show(d.id) + (d.init ? " = " + show(d.init) : "")).join(", ");
    case "ExpressionStatement": return show(n.expression);
    case "ObjectExpression": return "{…}";
    case "ArrayExpression": return "[…]";
    default: return n.type.replace(/(Expression|Statement)$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  }
}

export function functionFlow(node: t.Node, parent: t.Node | undefined, path: string): Flow | undefined {
  if (node.type !== "FunctionDeclaration" && node.type !== "FunctionExpression" &&
      node.type !== "ArrowFunctionExpression" && node.type !== "ClassMethod" &&
      node.type !== "ObjectMethod" && node.type !== "ClassPrivateMethod") return;
  const name = "key" in node ? describe(node.key) : "id" in node && node.id ? node.id.name :
    parent?.type === "VariableDeclarator" ? describe(parent.id) :
    parent?.type === "CallExpression" ? describe(parent.callee) + " callback" : "Anonymous function";
  const nodes: FlowNode[] = [], edges: FlowEdge[] = [];
  const add = (n: t.Node, label: string, kind: FlowNode["kind"] = "action") => {
    if (nodes.length >= 48) throw tooLarge;
    return nodes.push({ label: label.slice(0, 160), path, line: n.loc?.start.line ?? 1, kind }) - 1;
  };
  const tooLarge = Symbol();
  function link(from: number, to: number, label = "") {
    edges.push({ from, to, label });
    return from;
  }
  // Work backwards so returns, throws and loop exits bypass later statements.
  interface Context { stop?: number; repeat?: number; handler?: number }
  function block(body: t.Statement[], next: number, ctx: Context, depth: number) {
    return body.reduceRight((tail, statement) => walk(statement, tail, ctx, depth + 1), next);
  }
  function walk(s: t.Statement, next: number, ctx: Context, depth: number): number {
    if (depth > 50) throw tooLarge;
    const sub = (child: t.Statement, tail = next, scope = ctx) => walk(child, tail, scope, depth + 1);
    switch (s.type) {
      case "EmptyStatement": case "FunctionDeclaration": return next;
      case "BlockStatement": return block(s.body, next, ctx, depth);
      case "IfStatement": {
        const test = add(s, describe(s.test), "decision");
        link(test, sub(s.consequent), "Yes");
        return link(test, s.alternate ? sub(s.alternate) : next, "No");
      }
      case "ReturnStatement": {
        if (s.argument?.type === "ConditionalExpression") {
          const { test, consequent, alternate } = s.argument;
          const choice = add(test, describe(test), "decision");
          link(choice, add(consequent, "Return " + describe(consequent), "end"), "Yes");
          return link(choice, add(alternate, "Return " + describe(alternate), "end"), "No");
        }
        return add(s, s.argument ? "Return " + describe(s.argument) : "Return", "end");
      }
      case "ThrowStatement": {
        const id = add(s, "Throw " + describe(s.argument), "error");
        return ctx.handler === undefined ? id : link(id, ctx.handler, "Catch");
      }
      case "BreakStatement": case "ContinueStatement": {
        const target = s.type === "BreakStatement" ? ctx.stop : ctx.repeat;
        if (s.label || target === undefined) throw tooLarge;
        return link(add(s, describe(s)), target);
      }
      case "ForStatement": case "ForOfStatement": case "ForInStatement":
      case "WhileStatement": case "DoWhileStatement": {
        const test = add(s, "right" in s ? "Next in " + describe(s.right) : s.test ? describe(s.test) : "Loop", "decision");
        const repeat = s.type === "ForStatement" && s.update ? link(add(s.update, describe(s.update)), test) : test;
        const body = sub(s.body, repeat, { ...ctx, stop: next, repeat });
        link(test, body, "Yes");
        if (s.type !== "ForStatement" || s.test) link(test, next, "No");
        return s.type === "DoWhileStatement" ? body : s.type === "ForStatement" && s.init ?
          link(add(s.init, describe(s.init)), test) : test;
      }
      case "SwitchStatement": {
        const choice = add(s, "Switch " + describe(s.discriminant), "decision");
        let tail = next;
        for (const c of [...s.cases].reverse()) {
          tail = block(c.consequent, tail, { ...ctx, stop: next }, depth);
          link(choice, tail, c.test ? "Case L" + c.loc?.start.line : "Default");
        }
        if (s.cases.every(c => c.test)) link(choice, next, "Other");
        return choice;
      }
      case "TryStatement": {
        // A finally block can override a pending return/throw. Keep it opaque.
        if (s.finalizer || !s.handler) return add(s, "Try / finally · see source", "end");
        const handler = link(add(s.handler, "Catch", "error"), sub(s.handler.body));
        const id = add(s, "Try", "decision");
        link(id, sub(s.block, next, { ...ctx, handler }), "Enter");
        return link(id, handler, "Error");
      }
      case "LabeledStatement": case "WithStatement": return add(s, "See source", "end");
      default: return link(add(s, describe(s)), next);
    }
  }
  const start = add(node, name, "start");
  const title = name + " · " + path + ":" + nodes[start].line;
  try {
    link(start, node.body.type === "BlockStatement"
      ? walk(node.body, add(node.body, "End", "end"), {}, 0)
      : add(node.body, "Return " + describe(node.body), "end"));
  } catch (e) {
    if (e !== tooLarge) throw e;
    return { title, functionId: path + ":" + node.start, nodes: [nodes[start], { ...nodes[start], label: "Complex flow · see source", kind: "end" }],
      edges: [{ from: 0, to: 1, label: "" }] };
  }
  const reachable = new Set([start]);
  for (const id of reachable) for (const e of edges) if (e.from === id) reachable.add(e.to);
  const order = Array.from(reachable);
  return { title, functionId: path + ":" + node.start, nodes: order.map(id => nodes[id]), edges: edges.filter(e => reachable.has(e.from))
    .map(e => ({ ...e, from: order.indexOf(e.from), to: order.indexOf(e.to) })) };
}
