// Driver contracts represented separately from local source functions. A known
// driver method can identify a receiver without supplying a local function body.
export type CallReference = { id: string } | { source: string; name: string };

export const mongoMethods = new Map<string, ReadonlyMap<string, MongoValue>>([
  ["MongoClient", new Map([["db", "Db"], ["connect", "promise:MongoClient"], ["close", "promise:unknown"]])],
  ["Db", new Map([["collection", "Collection"]])],
  ["Collection", new Map([
    ["find", "FindCursor"], ["aggregate", "AggregationCursor"],
    ["findOne", "promise:unknown"], ["countDocuments", "promise:unknown"],
    ["insertOne", "promise:unknown"], ["updateOne", "promise:unknown"],
    ["deleteOne", "promise:unknown"], ["createIndex", "promise:unknown"],
  ])],
  ["FindCursor", new Map([
    ["sort", "FindCursor"], ["limit", "FindCursor"], ["skip", "FindCursor"],
    ["project", "FindCursor"], ["toArray", "promise:array"],
  ])],
  ["AggregationCursor", new Map([
    ["sort", "AggregationCursor"], ["limit", "AggregationCursor"], ["skip", "AggregationCursor"],
    ["project", "AggregationCursor"], ["toArray", "promise:array"],
  ])],
]);

type DriverValue = "MongoClient" | "Db" | "Collection" | "FindCursor" | "AggregationCursor";
type Value = DriverValue | "array" | "unknown";
export type MongoValue = Value | `promise:${Value}`;
export const arrayReturningMethods = new Set(["map", "filter", "flatMap", "slice", "concat", "toSorted", "toReversed"]);

export const mongoChainMethods = new Set([
  ...[...mongoMethods.values()].flatMap(methods => [...methods.keys()]), ...arrayReturningMethods,
]);

export type MongoExpression =
  | { kind: "client" }
  | { kind: "array" }
  | { kind: "arrayParameter"; owner: string; slot: number }
  | { kind: "both"; left: MongoExpression; right: MongoExpression }
  | { kind: "tupleItem" | "arrayCatch"; value: MongoExpression }
  | { kind: "call"; target: CallReference }
  | { kind: "await"; value: MongoExpression }
  | { kind: "method"; name: string; value: MongoExpression }
  | { kind: "declaredClient"; client: MongoExpression };

export interface MongoFunctionEvidence {
  async: boolean;
  returns: MongoExpression[];
}
interface FunctionEvidence {
  path: string;
  arrayInputs?: (MongoExpression | null)[][];
  mongoResult?: MongoFunctionEvidence;
  cachedMongoClient?: boolean;
  arrayResult?: "sync" | "async";
  arrayResultUsesSplit?: boolean;
}

export function createMongoValueResolver(
  resolve: (path: string, target: CallReference) => FunctionEvidence | undefined,
  local: (owner: string) => FunctionEvidence | undefined,
  isDriver: (path: string) => boolean,
  nativePromiseArrays: () => boolean,
  nativeArrayResult: (usesSplit: boolean | undefined) => boolean,
) {
  const memo = new Map<FunctionEvidence, MongoValue>();
  const confirmedInputs = new Set<string>();
  function prove(
    path: string, expression: MongoExpression, seen: Set<FunctionEvidence>, budget: { remaining: number; inputs: Set<string> },
  ): MongoValue | undefined {
    if (--budget.remaining < 0) return;
    switch (expression.kind) {
      case "client":
        return isDriver(path) ? "MongoClient" : undefined;
      case "array":
        return "array";
      case "arrayParameter": {
        const fn = local(expression.owner);
        if (!fn?.arrayInputs?.length || !nativeArrayResult(false)) return;
        const key = JSON.stringify([expression.owner, expression.slot]);
        if (confirmedInputs.has(key)) return "array";
        if (budget.inputs.has(key) || budget.inputs.size >= 32) return;
        budget.inputs.add(key);
        const proven = fn.arrayInputs.every(args => {
          const argument = args[expression.slot];
          return !!argument && prove(fn.path, argument, seen, budget) === "array";
        });
        budget.inputs.delete(key);
        if (!proven) return;
        confirmedInputs.add(key);
        return "array";
      }
      case "both": {
        const left = prove(path, expression.left, seen, budget);
        return left && left === prove(path, expression.right, seen, budget) ? left : undefined;
      }
      case "tupleItem": {
        if (!nativePromiseArrays()) return;
        const value = prove(path, expression.value, seen, budget);
        return value?.startsWith("promise:") ? value.slice("promise:".length) as Value : value;
      }
      case "arrayCatch":
        return nativePromiseArrays() && prove(path, expression.value, seen, budget) === "promise:array"
          ? "promise:array" : undefined;
      case "await": {
        const result = prove(path, expression.value, seen, budget);
        return result?.startsWith("promise:") ? result.slice("promise:".length) as Value : result;
      }
      case "declaredClient": {
        if (!isDriver(path)) return;
        const client = prove(path, expression.client, seen, budget);
        if (client === "MongoClient") return client;
        // For a typed Db boundary backed by a cached client, corroborate the
        // driver import with the exact factory's constructor-backed cache writes.
        const source = expression.client.kind === "await" ? expression.client.value : undefined;
        if (source?.kind === "call") {
          const factory = resolve(path, source.target);
          if (factory?.cachedMongoClient && isDriver(factory.path)) return "MongoClient";
        }
        return;
      }
      case "method": {
        const value = prove(path, expression.value, seen, budget);
        if (value === "array" && arrayReturningMethods.has(expression.name)) return "array";
        return value ? mongoMethods.get(value)?.get(expression.name) : undefined;
      }
      case "call": {
        const fn = resolve(path, expression.target);
        if (!fn) return;
        if (fn.arrayResult && nativeArrayResult(fn.arrayResultUsesSplit))
          return fn.arrayResult === "async" ? "promise:array" : "array";
        const cached = memo.get(fn);
        if (cached) return cached;
        if (!fn.mongoResult || seen.has(fn) || seen.size >= 32) return;
        seen.add(fn);
        let result: MongoValue | undefined;
        for (const returned of fn.mongoResult.returns) {
          const value = prove(fn.path, returned, seen, budget);
          const next = fn.mongoResult.async && value && !value.startsWith("promise:")
            ? `promise:${value as Value}` as MongoValue : value;
          if (!next || (result && result !== next)) {
            result = undefined;
            break;
          }
          result = next;
        }
        seen.delete(fn);
        if (result) memo.set(fn, result);
        return result;
      }
    }
  }
  return (path: string, expression: MongoExpression) => prove(path, expression, new Set(), { remaining: 256, inputs: new Set() });
}
