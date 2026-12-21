import type { Flow, FlowEdge, FlowNode } from "./sourceFlows";

export interface Step {
  label: string;
  line: number;
  exit?: "return" | "throw" | "break" | "continue";
  branches?: { label: string; steps: Step[] }[];
  selection?: boolean;
  fallthrough?: boolean;
  loop?: Step[];
  update?: Step;
  postTest?: boolean;
  always?: boolean;
  handler?: Step[];
  attempt?: Step[];
}

// Link continuations backwards, then number only reachable statements. Never
// connect a terminating branch to text which happens to follow it in the file.
export function controlFlow(path: string, name: string, line: number, steps: Step[]): Flow {
  const title = name + " · " + path + ":" + line;
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const limit = Symbol();
  function add(s: Step, kind: FlowNode["kind"]) {
    if (nodes.length >= 48) throw limit;
    return nodes.push({ path, line: s.line, label: s.label.slice(0, 160), kind }) - 1;
  }
  function link(from: number, to: number, label = "") {
    edges.push({ from, to, label });
    return from;
  }
  interface Scope { break?: number; continue?: number; throw?: number }
  function sequence(body: Step[], tail: number, scope: Scope): number {
    return body.reduceRight((next, step) => {
      if (step.exit) {
        const target = step.exit === "return" ? undefined : scope[step.exit];
        const id = add(step, step.exit === "throw" ? "error" : target === undefined ? "end" : "action");
        return target === undefined ? id : link(id, target);
      }
      if (step.branches) {
        const id = add(step, "decision");
        let tail = next;
        const inner = step.selection ? { ...scope, break: next } : scope;
        const targets = step.branches.slice().reverse().map(branch => {
          tail = sequence(branch.steps, step.fallthrough ? tail : next, inner);
          return { target: tail, label: branch.label };
        });
        for (const branch of targets.reverse()) link(id, branch.target, branch.label);
        return id;
      }
      if (step.loop) {
        const id = add(step, "decision");
        const repeat = step.update ? link(add(step.update, "action"), id) : id;
        const body = sequence(step.loop, repeat, { ...scope, break: next, continue: repeat });
        link(id, body, "Yes");
        if (!step.always) link(id, next, "No");
        return step.postTest ? body : id;
      }
      if (step.attempt && step.handler) {
        const id = add(step, "decision");
        const handler = sequence(step.handler, next, scope);
        link(id, sequence(step.attempt, next, { ...scope, throw: handler }), "Enter");
        return link(id, handler, "Error");
      }
      return link(add(step, "action"), next);
    }, tail);
  }
  const start = add({ label: name, line }, "start");
  try {
    link(start, sequence(steps, add({ label: "End", line }, "end"), {}));
  } catch (error) {
    if (error !== limit) throw error;
    return { title, nodes: [nodes[0], { path, line, label: "Complex flow · see source", kind: "end" }],
      edges: [{ from: 0, to: 1, label: "" }] };
  }
  const reachable = new Set([start]);
  for (const id of reachable) for (const edge of edges) if (edge.from === id) reachable.add(edge.to);
  const order = [...reachable];
  return { title, nodes: order.map(id => nodes[id]), edges: edges.filter(e => reachable.has(e.from))
    .map(e => ({ ...e, from: order.indexOf(e.from), to: order.indexOf(e.to) })) };
}
