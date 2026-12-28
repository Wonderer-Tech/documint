import type { CallReference } from "./mongoCallEvidence";
import type { RuntimeProof } from "./runtimeCallEvidence";

export const stringLikeMethods = new Set([
  "trim", "trimStart", "trimEnd", "replace", "replaceAll", "split", "match", "matchAll",
  "toLowerCase", "toUpperCase", "padStart", "padEnd", "startsWith", "endsWith", "charAt", "charCodeAt",
]);

const stringReturningMethods = new Set([
  "trim", "trimStart", "trimEnd", "replace", "replaceAll", "toLowerCase", "toUpperCase",
  "padStart", "padEnd", "charAt", "slice", "substring", "substr", "concat", "repeat", "normalize", "toString", "valueOf",
]);

export type StringIntrinsic = "String" | "RegExp" | "JSON" | "Object" | "Array" | "URL" | "atob" | "Buffer" | "Promise";
export const stringIntrinsics: StringIntrinsic[] = ["String", "RegExp", "JSON", "Object", "Array", "URL", "atob", "Buffer", "Promise"];
export const isStringReturningMethod = (method: string) => stringReturningMethods.has(method);
export const replacesString = (method: string) => method === "replace" || method === "replaceAll";

export type StringProof =
  | { kind: "primitive"; intrinsic?: "String" | "JSON" | "URL" | "atob" | "Buffer" }
  | { kind: "runtime"; value: RuntimeProof }
  | { kind: "both"; left: StringProof; right: StringProof }
  | { kind: "method"; receiver: StringProof; regex?: true }
  | { kind: "call"; target: CallReference; awaited: boolean };

export type StringUse = { receiver: StringProof; method: string };

interface StringFunction {
  path: string;
  stringResult?: { async: boolean; returns: StringProof[] };
}

export function createStringValueResolver(
  resolve: (path: string, target: CallReference) => StringFunction | undefined,
  intact: (name: StringIntrinsic) => boolean,
  runtimeString: (path: string, proof: RuntimeProof) => boolean,
) {
  const confirmed = new Set<StringFunction>();
  function prove(path: string, proof: StringProof, stack: Set<StringFunction>, budget: { remaining: number }): boolean {
    if (--budget.remaining < 0) return false;
    switch (proof.kind) {
      case "primitive":
        return !proof.intrinsic || intact(proof.intrinsic) &&
          (proof.intrinsic !== "JSON" || intact("Object") && intact("Array"));
      case "runtime":
        return runtimeString(path, proof.value);
      case "both":
        return prove(path, proof.left, stack, budget) && prove(path, proof.right, stack, budget);
      case "method":
        return intact("String") && (!proof.regex || intact("RegExp")) && prove(path, proof.receiver, stack, budget);
      case "call": {
        const fn = resolve(path, proof.target);
        if (!fn?.stringResult || fn.stringResult.async !== proof.awaited) return false;
        if (confirmed.has(fn)) return true;
        if (stack.has(fn) || stack.size >= 32) return false;
        stack.add(fn);
        const proven = fn.stringResult.returns.every(value => prove(fn.path, value, stack, budget));
        stack.delete(fn);
        if (proven) confirmed.add(fn);
        return proven;
      }
    }
  }
  return (path: string, proof: StringProof) => prove(path, proof, new Set(), { remaining: 256 });
}
