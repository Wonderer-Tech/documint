import type { CallReference } from "./mongoCallEvidence";

export type RuntimeValue = "Document" | "Window" | "Element" | "Node" | "Selection" | "Range" | "TreeWalker" |
  "Hash" | "Hmac" | "Buffer" | "Number" | "Set" | "MediaElement" | "MediaPromise" | "null";
type RuntimeSource = "crypto" | "node:crypto" | "buffer" | "node:buffer" | "react";

type Contract = { target: string; result?: RuntimeValue };
const contract = (type: string, method: string, result?: RuntimeValue): Contract =>
  ({ target: type + "." + method, result });

const contracts = new Map<RuntimeValue, Map<string, Contract>>([
  ["Document", new Map([
    ["createElement", contract("Document", "createElement", "Element")],
    ["querySelector", contract("Document", "querySelector", "Element")],
    ["getElementById", contract("Document", "getElementById", "Element")],
    ["getSelection", contract("Document", "getSelection", "Selection")],
    ["createTreeWalker", contract("Document", "createTreeWalker", "TreeWalker")],
    ["createRange", contract("Document", "createRange", "Range")],
  ])],
  ["Window", new Map([["getSelection", contract("Window", "getSelection", "Selection")]])],
  ["Element", new Map([
    ["closest", contract("Element", "closest", "Element")],
    ["querySelector", contract("Element", "querySelector", "Element")],
    ["getAttribute", contract("Element", "getAttribute")],
    ["append", contract("Element", "append")],
    ["remove", contract("Element", "remove")],
    ["replaceWith", contract("Element", "replaceWith")],
    ["cloneNode", contract("Node", "cloneNode", "Element")],
  ])],
  ["Selection", new Map([
    ["getRangeAt", contract("Selection", "getRangeAt", "Range")],
    ["removeAllRanges", contract("Selection", "removeAllRanges")],
    ["addRange", contract("Selection", "addRange")],
  ])],
  ["Range", new Map([["cloneRange", contract("Range", "cloneRange", "Range")]])],
  ["TreeWalker", new Map([["nextNode", contract("TreeWalker", "nextNode", "Node")]])],
  ["Hash", new Map([
    ["update", contract("node:crypto.Hash", "update", "Hash")],
    ["digest", contract("node:crypto.Hash", "digest")],
  ])],
  ["Hmac", new Map([
    ["update", contract("node:crypto.Hmac", "update", "Hmac")],
    ["digest", contract("node:crypto.Hmac", "digest")],
  ])],
  ["Buffer", new Map([["toString", contract("Buffer.prototype", "toString")]])],
  ["Number", new Map([["toString", contract("Number.prototype", "toString")]])],
  ["Set", new Map([["add", contract("Set.prototype", "add", "Set")]])],
  ["MediaElement", new Map([["play", contract("HTMLMediaElement", "play", "MediaPromise")]])],
  ["MediaPromise", new Map([["catch", contract("Promise.prototype", "catch")]])],
]);

const properties: Partial<Record<RuntimeValue, ReadonlyMap<string, RuntimeValue>>> = {
  Document: new Map([["body", "Element"], ["documentElement", "Element"]]),
  Element: new Map([["parentElement", "Element"]]),
  Node: new Map([["parentElement", "Element"]]),
  Selection: new Map([["anchorNode", "Node"], ["focusNode", "Node"]]),
  Range: new Map([["startContainer", "Node"], ["endContainer", "Node"], ["commonAncestorContainer", "Node"]]),
};

export const runtimeMethodNames = new Set([...contracts.values()].flatMap(table => [...table.keys()]));
export const runtimePropertyNames = new Set(Object.values(properties).flatMap(table => [...table.keys()]));
export const runtimeGuards = [
  "Document", "document", "Window", "window", "Element", "HTMLElement", "Node", "Selection", "Range", "TreeWalker",
  "Set", "Buffer", "Number", "Math", "getSelection", "import:crypto", "import:buffer",
  "HTMLMediaElement", "HTMLVideoElement", "HTMLAudioElement", "Promise", "import:react",
];
const owners: Partial<Record<RuntimeValue, readonly string[]>> = {
  Document: ["Document", "document"],
  Window: ["Window", "window"],
  Element: ["Element", "HTMLElement", "Node"],
  Hash: ["import:crypto"],
  Hmac: ["import:crypto"],
  Buffer: ["Buffer", "import:buffer"],
  MediaElement: ["HTMLMediaElement", "HTMLVideoElement", "HTMLAudioElement", "HTMLElement", "Element", "Node", "import:react"],
  MediaPromise: ["Promise"],
};

export type RuntimeProof =
  | { kind: "known"; value: RuntimeValue; source?: RuntimeSource; guard?: string }
  | { kind: "call"; target: CallReference }
  | { kind: "stateCall"; target: CallReference; argument: RuntimeProof }
  | { kind: "reactState"; values: RuntimeProof[] }
  | { kind: "parameter"; owner: string; slot: number }
  | { kind: "method" | "property"; name: string; receiver: RuntimeProof }
  | { kind: "element"; receiver: RuntimeProof }
  | { kind: "merge"; left: RuntimeProof; right: RuntimeProof };

interface RuntimeFunction {
  id: string;
  path: string;
  runtimeResult?: RuntimeProof[];
  runtimeInputs?: (RuntimeProof | null)[][];
}

export function createRuntimeResolver(
  resolve: (path: string, target: CallReference) => RuntimeFunction | undefined,
  resolveLocal: (owner: string) => RuntimeFunction | undefined,
  intact: (name: string) => boolean,
  isExternal: (path: string, source: string) => boolean,
) {
  const memo = new Map<RuntimeFunction, RuntimeValue>();
  const inputMemo = new Map<string, RuntimeValue>();
  const callInputs = new Map<string, RuntimeValue>();
  const supported = (value: RuntimeValue) => value === "null" || (owners[value] ?? [value]).every(intact);
  function method(value: RuntimeValue, name: string) {
    if (!supported(value) || value === "Window" && name === "getSelection" && !intact("getSelection")) return;
    return contracts.get(value)?.get(name);
  }
  function merge(left: RuntimeValue | undefined, right: RuntimeValue | undefined): RuntimeValue | undefined {
    if (!left || !right) return;
    return left === right || right === "null" ? left : left === "null" ? right : undefined;
  }
  function prove(path: string, expression: RuntimeProof, seen: Set<RuntimeFunction>, inputs: Set<string>, budget: { remaining: number }): RuntimeValue | undefined {
    if (--budget.remaining < 0) return;
    switch (expression.kind) {
      case "known":
        if (supported(expression.value) && (!expression.guard || intact(expression.guard)) &&
          (!expression.source || isExternal(path, expression.source))) return expression.value;
        return;
      case "merge":
        return merge(prove(path, expression.left, seen, inputs, budget), prove(path, expression.right, seen, inputs, budget));
      case "element": {
        const receiver = prove(path, expression.receiver, seen, inputs, budget);
        return (receiver === "Node" || receiver === "Element") && supported("Element") ? "Element" : undefined;
      }
      case "property":
      case "method": {
        const receiver = prove(path, expression.receiver, seen, inputs, budget);
        if (!receiver) return;
        const result = expression.kind === "method" ? method(receiver, expression.name)?.result :
          properties[receiver]?.get(expression.name);
        return result && supported(result) ? result : undefined;
      }
      case "reactState": {
        if (!intact("import:react") || !isExternal(path, "react")) return;
        return agree(path, expression.values, seen, inputs, budget);
      }
      case "parameter": {
        if (callInputs.has(expression.owner)) return expression.slot === 0 ? callInputs.get(expression.owner) : undefined;
        const fn = resolveLocal(expression.owner);
        const calls = fn?.runtimeInputs;
        if (!fn || !calls?.length) return;
        const key = JSON.stringify([expression.owner, expression.slot]);
        const cached = !callInputs.size ? inputMemo.get(key) : undefined;
        if (cached) return cached;
        if (inputs.has(key) || inputs.size >= 32) return;
        inputs.add(key);
        let value: RuntimeValue | undefined;
        for (const [index, args] of calls.entries()) {
          const argument = args[expression.slot];
          const next = argument ? prove(fn.path, argument, seen, inputs, budget) : undefined;
          value = index === 0 ? next : merge(value, next);
          if (!value) break;
        }
        inputs.delete(key);
        if (value && !callInputs.size) inputMemo.set(key, value);
        return value;
      }
      case "stateCall":
      case "call": {
        const fn = resolve(path, expression.target);
        if (!fn?.runtimeResult || seen.has(fn) || seen.size >= 32) return;
        const specialized = expression.kind === "stateCall";
        const cached = !specialized && !callInputs.size ? memo.get(fn) : undefined;
        if (cached) return cached;
        if (specialized) {
          const argument = prove(path, expression.argument, seen, inputs, budget);
          if (!argument) return;
          callInputs.set(fn.id, argument);
        }
        seen.add(fn);
        const value = agree(fn.path, fn.runtimeResult, seen, inputs, budget);
        seen.delete(fn);
        if (specialized) callInputs.delete(fn.id);
        if (value && !specialized && !callInputs.size) memo.set(fn, value);
        return value;
      }
    }
  }
  function agree(path: string, values: RuntimeProof[], seen: Set<RuntimeFunction>, inputs: Set<string>, budget: { remaining: number }) {
    let value: RuntimeValue | undefined;
    for (const [index, expression] of values.entries()) {
      const next = prove(path, expression, seen, inputs, budget);
      value = index === 0 ? next : merge(value, next);
      if (!value) break;
    }
    return value;
  }
  return (path: string, expression: RuntimeProof, name: string) => {
    const receiver = prove(path, expression, new Set(), new Set(), { remaining: 256 });
    return receiver ? method(receiver, name)?.target : undefined;
  };
}
