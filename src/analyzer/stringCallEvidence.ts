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
  | { kind: "parameter"; owner: string; slot: number }
  | { kind: "runtime"; value: RuntimeProof; nullable?: true }
  | { kind: "both"; left: StringProof; right: StringProof }
  | { kind: "method"; receiver: StringProof; regex?: true }
  | { kind: "call"; target: CallReference; awaited: boolean };

export type StringUse = { receiver: StringProof; method: string };

interface StringFunction {
  path: string;
  stringInputs?: (StringProof | null)[][];
  stringResult?: { async: boolean; returns: StringProof[] };
}

export function createStringValueResolver(
  resolve: (path: string, target: CallReference) => StringFunction | undefined,
  local: (owner: string) => StringFunction | undefined,
  intact: (name: StringIntrinsic) => boolean,
  runtimeString: (path: string, proof: RuntimeProof, nullable?: true) => boolean,
) {
  const confirmed = new Set<StringFunction>();
  const confirmedInputs = new Set<string>();
  function prove(path: string, proof: StringProof, stack: Set<StringFunction>, budget: { remaining: number; inputs: Set<string> }): boolean {
    if (--budget.remaining < 0) return false;
    switch (proof.kind) {
      case "primitive":
        return !proof.intrinsic || intact(proof.intrinsic) &&
          (proof.intrinsic !== "JSON" || intact("Object") && intact("Array"));
      case "parameter": {
        const fn = local(proof.owner);
        if (!fn?.stringInputs?.length) return false;
        const key = JSON.stringify([proof.owner, proof.slot]);
        if (confirmedInputs.has(key)) return true;
        if (budget.inputs.has(key) || budget.inputs.size >= 32) return false;
        budget.inputs.add(key);
        const proven = fn.stringInputs.every(args => {
          const argument = args[proof.slot];
          return !!argument && prove(fn.path, argument, stack, budget);
        });
        budget.inputs.delete(key);
        if (proven) confirmedInputs.add(key);
        return proven;
      }
      case "runtime":
        return runtimeString(path, proof.value, proof.nullable);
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
  return (path: string, proof: StringProof) => prove(path, proof, new Set(), { remaining: 256, inputs: new Set() });
}
