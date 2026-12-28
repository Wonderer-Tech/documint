import type { CallReference } from "./mongoCallEvidence";

export type RuntimeValue = "Document" | "Window" | "Element" | "Node" | "Selection" | "Range" | "TreeWalker" |
  "Hash" | "Hmac" | "Buffer" | "Number" | "Set" | "MediaElement" | "MediaPromise" | "null" |
  "RegExp" | "FormData" | "URL" | "Date" | "Map" | "IntersectionObserver" | "DOMParser" | "DateTimeFormat" |
  "Response" | "FetchPromise" | "URLSearchParams" | "NextHeadersPromise" | "NextCookiesPromise" |
  "NextHeaders" | "NextCookies" | "DOMTokenList" | "NodeList" | "String" | "TextPromise";
type RuntimeSource = "crypto" | "node:crypto" | "buffer" | "node:buffer" | "react" | "mongodb" | "next/server" | "next/headers";

export interface RuntimeInvocation {
  target: string;
  guards: string[];
  source?: RuntimeSource;
}

export const nativeGlobalCalls = new Set(["Boolean", "Number", "String", "fetch", "encodeURIComponent",
  "decodeURIComponent", "atob", "btoa", "parseInt", "parseFloat"]);
const timers = ["setTimeout", "clearTimeout", "setInterval", "clearInterval"];
const windowMethods = [...timers, "getComputedStyle", "addEventListener", "removeEventListener", "prompt", "confirm"];
export const nativeStaticCalls = new Map<string, ReadonlySet<string>>(Object.entries({
  Array: ["from", "of", "isArray"],
  Object: ["entries", "keys", "values", "assign", "fromEntries", "hasOwn"],
  Math: ["max", "min", "floor", "ceil", "round", "abs", "trunc"],
  Date: ["now", "parse", "UTC"],
  JSON: ["parse", "stringify"],
  Number: ["isFinite", "isNaN", "isInteger", "isSafeInteger"],
  Promise: ["all", "allSettled", "race", "any", "resolve", "reject"],
  Buffer: ["from", "alloc", "isBuffer"],
  console: ["error", "warn", "log", "info", "debug"],
  AbortSignal: ["timeout", "abort", "any"],
  window: windowMethods,
  globalThis: timers,
  navigator: ["share"],
}).map(([root, methods]) => [root, new Set(methods)]));

export const nativeConstructors = [
  "FormData", "URL", "Date", "Map", "Set", "IntersectionObserver", "DOMParser", "RegExp", "Response", "URLSearchParams",
] as const satisfies readonly RuntimeValue[];

type Contract = { target: string; result?: RuntimeValue };
const contract = (type: string, method: string, result?: RuntimeValue): Contract =>
  ({ target: type + "." + method, result });

const methods = (type: string, names: string[]) => names.map(name => [name, contract(type, name)] as const);

const contracts = new Map<RuntimeValue, Map<string, Contract>>([
  ["Document", new Map([
    ["createElement", contract("Document", "createElement", "Element")],
    ["querySelector", contract("Document", "querySelector", "Element")],
    ["getElementById", contract("Document", "getElementById", "Element")],
    ["getSelection", contract("Document", "getSelection", "Selection")],
    ["createTreeWalker", contract("Document", "createTreeWalker", "TreeWalker")],
    ["createRange", contract("Document", "createRange", "Range")],
    ["querySelectorAll", contract("Document", "querySelectorAll", "NodeList")],
    ...methods("Document", ["execCommand", "queryCommandState"]),
    ...methods("EventTarget", ["addEventListener", "removeEventListener"]),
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
    ["querySelectorAll", contract("Element", "querySelectorAll", "NodeList")],
    ...methods("Element", ["setAttribute", "removeAttribute", "after", "insertAdjacentHTML"]),
    ...methods("Node", ["insertBefore", "removeChild"]),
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
  ["Set", new Map(methods("Set.prototype", ["add", "has", "delete", "values"]))],
  ["Map", new Map(methods("Map.prototype", ["get", "set", "has", "delete", "values", "entries"]))],
  ["RegExp", new Map(methods("RegExp.prototype", ["test", "exec"]))],
  ["Date", new Map(methods("Date.prototype", ["toLocaleDateString", "getFullYear", "getTime", "toISOString"]))],
  ["FormData", new Map(methods("FormData", ["append", "get", "getAll", "has", "set", "delete"]))],
  ["URL", new Map(methods("URL", ["toString", "toJSON"]))],
  ["URLSearchParams", new Map(methods("URLSearchParams", ["get", "getAll", "set", "append", "delete", "has"]))],
  ["DOMTokenList", new Map(methods("DOMTokenList", ["add", "remove", "contains", "toggle", "replace"]))],
  ["IntersectionObserver", new Map(methods("IntersectionObserver", ["disconnect", "unobserve", "observe"]))],
  ["DOMParser", new Map([["parseFromString", contract("DOMParser", "parseFromString", "Document")]])],
  ["DateTimeFormat", new Map(methods("Intl.DateTimeFormat", ["format", "formatToParts"]))],
  ["NodeList", new Map(methods("NodeList", ["forEach", "item", "entries", "keys", "values"]))],
  ["Response", new Map([
    ["text", contract("Response", "text", "TextPromise")],
    ...methods("Response", ["json", "blob", "arrayBuffer", "formData"]),
  ])],
  ["NextHeaders", new Map(methods("Headers", ["get", "has"]))],
  ["NextCookies", new Map(methods("Next.js Cookies", ["get", "getAll", "has", "set", "delete"]))],
  ["MediaElement", new Map([["play", contract("HTMLMediaElement", "play", "MediaPromise")]])],
  ["MediaPromise", new Map([["catch", contract("Promise.prototype", "catch")]])],
]);

const properties: Partial<Record<RuntimeValue, ReadonlyMap<string, RuntimeValue>>> = {
  Document: new Map([["body", "Element"], ["documentElement", "Element"]]),
  Element: new Map([["parentElement", "Element"], ["classList", "DOMTokenList"],
    ["tagName", "String"], ["innerHTML", "String"], ["outerHTML", "String"], ["textContent", "String"]]),
  URL: new Map([["searchParams", "URLSearchParams"], ["href", "String"], ["hostname", "String"],
    ["host", "String"], ["pathname", "String"], ["origin", "String"], ["protocol", "String"], ["search", "String"]]),
  Node: new Map([["parentElement", "Element"]]),
  Selection: new Map([["anchorNode", "Node"], ["focusNode", "Node"]]),
  Range: new Map([["startContainer", "Node"], ["endContainer", "Node"], ["commonAncestorContainer", "Node"]]),
};

export const runtimeMethodNames = new Set([...contracts.values()].flatMap(table => [...table.keys()]));
export const runtimePropertyNames = new Set(Object.values(properties).flatMap(table => [...table.keys()]));
export const runtimeGuards = new Set([
  "Document", "document", "Window", "window", "Element", "HTMLElement", "Node", "Selection", "Range", "TreeWalker",
  "Set", "Buffer", "Number", "Math", "getSelection", "import:crypto", "import:buffer",
  "HTMLMediaElement", "HTMLVideoElement", "HTMLAudioElement", "Promise", "import:react",
  ...nativeGlobalCalls, ...nativeStaticCalls.keys(), ...nativeConstructors, ...windowMethods,
  "Intl", "EventTarget", "DOMTokenList", "NodeList", "Headers", "import:mongodb", "import:next/server", "import:next/headers",
]);
const owners: Partial<Record<RuntimeValue, readonly string[]>> = {
  Document: ["Document", "document"],
  Window: ["Window", "window"],
  Element: ["Element", "HTMLElement", "Node"],
  Hash: ["import:crypto"],
  Hmac: ["import:crypto"],
  Buffer: ["Buffer", "import:buffer"],
  MediaElement: ["HTMLMediaElement", "HTMLVideoElement", "HTMLAudioElement", "HTMLElement", "Element", "Node", "import:react"],
  MediaPromise: ["Promise"],
  FetchPromise: ["fetch", "Promise"],
  TextPromise: ["Response", "Promise"],
  DateTimeFormat: ["Intl"],
  NextHeadersPromise: ["import:next/headers", "Promise"],
  NextCookiesPromise: ["import:next/headers", "Promise"],
  NextHeaders: ["import:next/headers", "Headers"],
  NextCookies: ["import:next/headers"],
};

export type RuntimeProof =
  | { kind: "known"; value: RuntimeValue; source?: RuntimeSource; guard?: string }
  | { kind: "call"; target: CallReference }
  | { kind: "stateCall"; target: CallReference; argument: RuntimeProof }
  | { kind: "reactState"; values: RuntimeProof[] }
  | { kind: "await"; value: RuntimeProof }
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
    const result = contracts.get(value)?.get(name);
    return result?.target.startsWith("EventTarget.") && !intact("EventTarget") ? undefined : result;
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
      case "await": {
        const result = prove(path, expression.value, seen, inputs, budget);
        const awaited = result === "FetchPromise" ? "Response" : result === "NextHeadersPromise" ? "NextHeaders" :
          result === "NextCookiesPromise" ? "NextCookies" : result === "TextPromise" ? "String" : undefined;
        return awaited && supported(awaited) ? awaited : undefined;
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
  const value = (path: string, expression: RuntimeProof) =>
    prove(path, expression, new Set(), new Set(), { remaining: 256 });
  return {
    value,
    target(path: string, expression: RuntimeProof, name: string) {
      const receiver = value(path, expression);
      return receiver ? method(receiver, name)?.target : undefined;
    },
  };
}
