import { SecurityCollector, propertyName, securityLiteral, type SecurityFacts, type ApiOrigin } from "./securityFacts";
import { collectDependencyFacts, dependencySite, literalModule, type DependencyFacts } from "./dependencyFacts";
import { babelSite, babelUnreachable, deadFacts, moduleUses, type DeadFacts, type DeadSite } from "./deadCode";
import { type HttpMethod, HTTP_METHODS, safeApiPattern, safeApiName, type ApiRouteRegistration, type ResolvedApiRoute, type ApiRouteFacts, type ApiRouter, type ApiRouterRef, type ApiHandlerEvidence, type ApiRequestLocation, type ApiResponseEvidence } from "./apiEvidence";
import { callRange, callSiteKey, DataCollector, type CallRange, type DataFacts, type RecognizedCallSite } from "./jsDataFlow";
import { arrayReturningMethods, createMongoValueResolver, mongoChainMethods, mongoMethods, type CallReference, type MongoExpression, type MongoFunctionEvidence } from "./mongoCallEvidence";
import { createStringValueResolver, isStringReturningMethod, replacesString, stringIntrinsics, stringLikeMethods, type StringIntrinsic, type StringProof, type StringUse } from "./stringCallEvidence";
import { relativeModulePath } from "./jsModuleResolution";
import { createRuntimeResolver, nativeConstructors, nativeGlobalCalls, nativeStaticCalls, runtimeGuards, runtimeMethodNames,
  runtimePropertyNames, type RuntimeInvocation, type RuntimeProof, type RuntimeValue } from "./runtimeCallEvidence";
import { VISITOR_KEYS, isNodesEquivalent, isReferenced } from "@babel/types";
import type * as t from "@babel/types";
import type { ProjectAnalysis } from "./sourceAnalyzer";

export interface CallFunction { callableResult?: Reference[]; runtimeResult?: RuntimeProof[]; runtimeInputs?: (RuntimeProof | null)[][]; stringInputs?: (StringProof | null)[][]; arrayInputs?: (MongoExpression | null)[][]; stringResult?: { async: boolean; returns: StringProof[] }; mongoResult?: MongoFunctionEvidence; cachedMongoClient?: boolean; arrayResult?: "sync" | "async"; arrayResultUsesSplit?: boolean; asyncResult?: boolean; serverAction?:boolean; id: string; name: string; path: string; line: number }
type Reference = CallReference;
type Value = Reference | { namespace: string };
export interface JourneyEntry {
  id: string; kind: "route" | "jsx" | "dom" | "module" | "export";
  label: string; path: string; line: number; column: number;
  targets: { id: string; label: string }[]; unresolved: number;
  api?: ResolvedApiRoute;
}
interface EntryFact {
  kind: "route" | "jsx" | "dom" | "export"; label: string; line: number; column: number;
  targets: { target?: Reference; label: string }[];
  api?: ApiRouteRegistration;
}
export interface WebStep { form?:boolean; owner:string; path:string; line:number; method:string; url?:string; database?:string }
export type UnresolvedCallReason = "externalImport" | "dynamicReceiver" | "localBinding" | "ambiguousSite" | "missingSignature";

export type DynamicReceiverKind = "runtime" | "imported" | "produced" | "property" | "literal" | "unknown";
export type CallResultKind = "arrayNamed" | "stringNamed" | "cursorNamed" | "other";
export type ProducedReceiverKind = "call" | "constructor" | "awaited" | "dynamicImport";
type ReceiverOrigin = Exclude<DynamicReceiverKind, "produced"> | ProducedReceiverKind;
type SplitProof = { receiver: StringProof; regex?: true };
type ArrayUse = { method: string; callback?: Reference } & ({ kind: "local" | "callback" } | { kind: "split"; proof: SplitProof } | { kind: "import"; source: string; name: string });
type ResultCallback = { target: Reference } & (
  { receiver: Reference; kind: "promise" | "array" | "awaitedArray" } | { source: string; kind: "package" }
);

export interface CallFacts {
  webSteps?:WebStep[];
  functions: CallFunction[];
  mongoDriverWritten?: boolean;
  changedStringIntrinsics?: StringIntrinsic[];
  changedRuntimeRoots?: string[];
  literalArrayExports?: string[];
  arrayImportEscapes?: { source: string; name?: string }[];
  calls: { returnedCallable?: Reference; invocation?: RuntimeInvocation; reactCache?: Reference; runtime?: { receiver: RuntimeProof; method: string; callback?: Reference }; otherMethod?: string; arrayUse?: ArrayUse; arrayMethod?: string; stringUse?: StringUse; stringMethod?: string; mongo?: { receiver: MongoExpression; method: string; callback?: Reference }; caller: string; target?: Reference; dynamicReceiver?: boolean; receiverKind?: ReceiverOrigin; callResultKind?: CallResultKind; resultCallback?: ResultCallback; render?:boolean; dispatch?:boolean; scheduled?:boolean; range?:CallRange; line: number; column: number }[];
  exports: { name: string; target?: Reference }[];
  stars: string[];
  data?: DataFacts;
  entries: EntryFact[];
  api?: ApiRouteFacts;
}
export interface CallGraph {
  functions: CallFunction[];
  edges: { from: string; to: string; sites: { line: number; column: number; range?:CallRange; render?:boolean; dispatch?:boolean; scheduled?:boolean }[] }[];
  unresolved: number;
  unresolvedByCaller: Record<string, number>;
  unresolvedSites?: Record<string, UnresolvedCallReason>;
  dynamicReceiverSites?: Record<string, ReceiverOrigin>;
  mongoCallSites?: Record<string, RecognizedCallSite>;
  stringCallSites?: Record<string, RecognizedCallSite>;
  arrayCallSites?: Record<string, RecognizedCallSite>;
  runtimeCallSites?: Record<string, RecognizedCallSite>;
  unresolvedOtherSites?: Record<string, string>;
  unresolvedArraySites?: Record<string, string>;
  unresolvedStringSites?: Record<string, string>;
  callResultSites?: Record<string, CallResultKind>;
  entries: JourneyEntry[];
}

interface Binding {
  collectionItem?: { node: t.Node; scope: Scope; method?: string; entry?: true };
  reactEvent?: RuntimeValue;
  runtimeParameter?: { owner: string; slot: number };
  reactDispatch?: { call: t.CallExpression; scope: Scope };
  reactState?: { call: t.CallExpression; scope: Scope; setter: string };
  fieldAlias?: { node: t.Node; scope: Scope; name: string };
  tuple?: { init: t.Node; index: number; scope: Scope };
  arrayOwner?: string;
  actionState?: { call: t.CallExpression; scope: Scope };
  data?: string;
  value?: Value;
  alias?: { node: t.Node; scope: Scope };
  written?: boolean;
  ambient?: boolean;
}
interface Scope { types?: Map<string, boolean>; parent?: Scope; bindings: Map<string, Binding>; variable?: boolean }
const scopeOf = (parent?: Scope, variable = false): Scope => ({ parent, bindings: new Map(), variable });
const lineOf = (node: t.Node) => node.loc?.start.line ?? 1;
const nameOf = (node: t.Identifier | t.StringLiteral) => node.type === "Identifier" ? node.name : node.value;

// These names identify the receiver's source origin, not a verified
// implementation of the property being invoked.
const runtimeReceivers = new Set(["Array", "Object", "Math", "JSON", "Number", "String", "Date", "Promise",
  "Symbol", "Reflect", "RegExp", "Intl", "console", "window", "document", "globalThis", "navigator", "location",
  "performance", "Buffer", "process", "Response", "Request", "AbortSignal", "FormData", "URL", "URLSearchParams"]);

const arrayCallbackMethods = new Set(["map", "flatMap", "filter", "find", "findIndex",
  "findLast", "findLastIndex", "some", "every", "forEach", "reduce", "reduceRight", "sort", "toSorted"]);
const arrayNames = new Set([...arrayCallbackMethods, ...arrayReturningMethods, "join", "pop", "push", "at", "includes", "indexOf", "lastIndexOf"]);
const arrayMethods = new Set([...arrayNames, "entries"]);
const elementClasses = new Set(["Element", "HTMLElement", "HTMLImageElement", "HTMLVideoElement", "HTMLAnchorElement", "HTMLTableCellElement", "SVGElement"]);

function lookup(scope: Scope | undefined, name: string): Binding | undefined {
  while (scope) {
    const binding = scope.bindings.get(name);
    if (binding) return binding;
    scope = scope.parent;
  }
}
function bindType(scope: Scope, name: string, isMongoDb: boolean) {
  const types = scope.types ??= new Map();
  types.set(name, isMongoDb && !types.has(name));
}
function mongoDbType(scope: Scope | undefined, name: string): boolean {
  while (scope) {
    const type = scope.types?.get(name);
    if (type !== undefined) return type;
    scope = scope.parent;
  }
  return false;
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
export function collectCallFacts(program: t.Program, path: string): CallFacts & { deadCode: DeadFacts; dependencyFacts: DependencyFacts; securityFacts: SecurityFacts; securityRedactions:{start:number;end:number}[] } {
  const root = scopeOf(undefined, true);
  const data = new DataCollector<Scope>(path, (scope, name) => lookup(scope, name)?.data);
  const security=new SecurityCollector<Scope>(path);
  const securityParameters:{node:string;owner:string;line:number;column:number;entry:"route"|"event"}[]=[];
  const functions: CallFunction[] = [];
  const ids = new Map<t.Node, string>();
  const returns = new Map<string, { node: t.Node | null | undefined; scope: Scope }[]>();
  const explicitReturns = new Set<string>();
  const returnTypes = new Map<string, { type: t.TSType; scope: Scope }>();
  const earlyElementGuards: { scope: Scope; identifier: string; constructor: t.Identifier; after: number; end: number }[] = [];
  const stringGuards: { scope: Scope; identifier: string; branch: t.Node }[] = [];
  const memberAssignments: { node: t.AssignmentExpression; scope: Scope }[] = [];
  const recordReturn = (owner: string, node: t.Node | null | undefined, scope: Scope) => {
    const values = returns.get(owner) ?? [];
    values.push({ node, scope });
    returns.set(owner, values);
  };
  const apiParameters = new Map<string, { request?: Binding; response?: Binding }>();
  const apiMembers: { caller: string; node: t.MemberExpression | t.OptionalMemberExpression; scope: Scope }[] = [];
  const pending: { caller: string; node: t.CallExpression | t.OptionalCallExpression; scope: Scope }[] = [];
  const webSteps:WebStep[]=[];
  const inlineActions=new Map<string,t.Function>();
  const asyncIds=new Set<string>();
  const serverModule=program.directives.some(d=>d.value.value==="use server");
  const forms:{node:t.JSXOpeningElement;scope:Scope;caller:string}[]=[];
  const renders: {caller:string; node:t.JSXOpeningElement; scope:Scope}[]=[];
  const mediaRefAttachments = new Set<t.Identifier>();
  const jsxHandlers: { node: t.JSXAttribute; scope: Scope }[] = [];
  const domCallbacks = new Map<t.Node, Reference>();
  const reactHostEvents = new Map<t.Node, RuntimeValue>();
  const customJsx = [program, ...program.body].some(node => node.leadingComments?.some(comment =>
    /@jsx(?:ImportSource|Runtime)?\s/.test(comment.value)));
  const reactHost = !customJsx && program.body.some(node => node.type === "ImportDeclaration" &&
    node.importKind !== "type" && node.source.value === "react");
  const hostEventNames = new Set(["onClick", "onMouseDown", "onMouseUp", "onPointerDown", "onPointerUp",
    "onSubmit", "onChange", "onInput", "onKeyDown", "onKeyUp", "onPaste", "onCopy", "onCut",
    "onDragEnter", "onDragOver", "onDragLeave", "onDrop"]);
  const receiverWrites: { node: t.Node; scope: Scope; property?: string; contentAssignment?: boolean }[] = [];
  const receiverAliases: { left: string; right: string; scope: Scope }[] = [];
  const writes: { name: string; scope: Scope }[] = [];
  const stars: string[] = [];
  const candidates: { name:string; node:t.Node; scope:Scope; binding:Binding }[] = [];
  const reads: { name:string; scope:Scope; owner:string; arrayLocal?:boolean;
    node?: t.Identifier; parent?: t.Node; grandparent?: t.Node;
    directCall?: t.CallExpression | t.OptionalCallExpression; refUse?: "attach" | "current" | "syntax" }[] = [];
  const candidate = (name:string,node:t.Node,scope:Scope,binding:Binding) => {
    if (scope !== root || program.sourceType === "module") candidates.push({name,node,scope,binding});
  };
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
    functions.push({ id, name: variable ?? direct ?? method ?? (parent?.type === "ExportDefaultDeclaration" ? "default" : "(anonymous)"), path, line: lineOf(node),
      ...(isFunction(node) && node.async && !node.generator ? { asyncResult: true } : {}) });
    ids.set(node, id);
    return id;
  }
  function receiverAlias(node: t.Node | null | undefined, depth = 0): string | undefined {
    if (!node || depth >= 16) return;
    node = unwrap(node);
    if (node.type === "Identifier") return node.name;
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression" &&
      ["sort", "limit", "skip", "project"].includes(propertyName(node.callee.property, node.callee.computed) ?? ""))
      return receiverAlias(node.callee.object, depth + 1);
  }
  function recordStringGuard(node: t.ConditionalExpression | t.IfStatement | t.LogicalExpression, scope: Scope) {
    const test = unwrap(node.type === "LogicalExpression" ? node.left : node.test);
    if (test.type !== "BinaryExpression" || (test.operator !== "===" && test.operator !== "!==")) return;
    const left = unwrap(test.left), right = unwrap(test.right);
    const operand = left.type === "UnaryExpression" ? left : right;
    const literal = operand === left ? right : left;
    const positive = test.operator === "===";
    const branch = node.type === "LogicalExpression"
      ? (node.operator === (positive ? "&&" : "||") ? node.right : undefined)
      : positive ? node.consequent : node.alternate;
    if (branch && operand.type === "UnaryExpression" && operand.operator === "typeof" &&
      operand.argument.type === "Identifier" && literal.type === "StringLiteral" && literal.value === "string")
      stringGuards.push({ scope, branch, identifier: operand.argument.name });
  }
  function earlyElementGuard(node: t.IfStatement, parent: t.Node | undefined, scope: Scope) {
    if (node.alternate || parent?.type !== "BlockStatement" || node.end == null || parent.end == null) return;
    const exit = node.consequent.type === "BlockStatement" && node.consequent.body.length === 1
      ? node.consequent.body[0] : node.consequent;
    if (exit.type !== "ReturnStatement" && exit.type !== "ThrowStatement") return;
    const test = unwrap(node.test);
    if (test.type !== "UnaryExpression" || test.operator !== "!") return;
    const comparison = unwrap(test.argument);
    if (comparison.type === "BinaryExpression" && comparison.operator === "instanceof" &&
      comparison.left.type === "Identifier" && comparison.right.type === "Identifier" &&
      elementClasses.has(comparison.right.name)) {
      earlyElementGuards.push({
        scope, identifier: comparison.left.name, constructor: comparison.right, after: node.end, end: parent.end,
      });
    }
  }
  function visit(node: t.Node, scope: Scope, caller: string, parent?: t.Node, grandparent?: t.Node): void {
    security.observe(node,scope,caller,parent);
    if (node.type === "IfStatement") earlyElementGuard(node, parent, scope);
    if (node.type === "ConditionalExpression" || node.type === "IfStatement" || node.type === "LogicalExpression")
      recordStringGuard(node, scope);
    if (node.type === "JSXOpeningElement" && node.name.type === "JSXIdentifier" &&
      ["video", "audio"].includes(node.name.name) && !node.attributes.some(attr => attr.type === "JSXSpreadAttribute")) {
      const refs = node.attributes.filter(attr => attr.type === "JSXAttribute" && attr.name.type === "JSXIdentifier" &&
        attr.name.name === "ref");
      if (refs.length === 1 && refs[0].type === "JSXAttribute") {
        const value = refs[0].value;
        if (value?.type === "JSXExpressionContainer" && value.expression.type === "Identifier")
          mediaRefAttachments.add(value.expression);
      }
    }
    if (reactHost && node.type === "JSXAttribute" && node.name.type === "JSXIdentifier" &&
      hostEventNames.has(node.name.name) && parent?.type === "JSXOpeningElement" &&
      parent.name.type === "JSXIdentifier" && /^[a-z]/.test(parent.name.name) && !parent.name.name.includes("-") &&
      node.value?.type === "JSXExpressionContainer") {
      const event = node.name.name;
      const callback = unwrap(node.value.expression);
      if (callback.type === "ArrowFunctionExpression") reactHostEvents.set(callback,
        ["onPaste", "onCopy", "onCut"].includes(event) ? "ReactClipboardEvent" :
          event.startsWith("onDrag") || event === "onDrop" ? "ReactDragEvent" : "ReactEvent");
    }
    if (isFunction(node)) {
      const id = functionId(node, parent);
      if(node.async){
        asyncIds.add(id);
        if(node.body.type==="BlockStatement" && node.body.directives.some(d=>d.value.value==="use server"))inlineActions.set(id,node);
      }
      if (node.type === "FunctionDeclaration" && node.id) {
        const binding:Binding = { value:{id} };
        bind(scope,node.id.name,binding);
        if(!sloppyScript || scope.variable)candidate(node.id.name,node,scope,binding);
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
      if (node.typeParameters?.type === "TSTypeParameterDeclaration")
        for (const param of node.typeParameters.params) bindType(self, param.name.name, false);
      if (node.returnType?.type === "TSTypeAnnotation") returnTypes.set(id, { type: node.returnType.typeAnnotation, scope: self });
      const parameters = scopeOf(self);
      const slots: string[][] = [];
      let rest: number | undefined;
      const parentCallee = (parent?.type === "CallExpression" || parent?.type === "OptionalCallExpression") &&
        parent.arguments[0] === node && node.type === "ArrowFunctionExpression" ? unwrap(parent.callee) : undefined;
      const callbackMember = parentCallee?.type === "MemberExpression" || parentCallee?.type === "OptionalMemberExpression"
        ? parentCallee : undefined;
      const method = callbackMember && propertyName(callbackMember.property, callbackMember.computed);
      for (const param of node.params) {
        if (param.type === "Identifier" && param.name === "this") continue;
        const names = patternNames(param);
        const targets = names.map(name => {
          const target = data.declaration(param, id, name, "parameter");
          bind(parameters, name, {
            data: target,
            ...(param.type === "Identifier" ? { runtimeParameter: { owner: id, slot: slots.length } } : {}),
            ...(param.type === "Identifier" && slots.length === 0 && callbackMember && method && arrayCallbackMethods.has(method) ?
              { collectionItem: { node: callbackMember.object, scope, method } } : {}),
            ...(param.type === "Identifier" && slots.length === 0 && reactHostEvents.has(node) ?
              { reactEvent: reactHostEvents.get(node) } : {}),
          });
          return target;
        });
        if (param.type === "RestElement") rest = slots.length;
        slots.push(targets);
        if (param.type === "AssignmentPattern") data.assign(param.right, parameters, id, targets, param, "default value");
      }
      data.signature(id, slots, rest, !!node.generator, !!node.async);
      // Express uses positional request/response parameters. Keep lexical
      // binding identities; do not infer meaning from parameter names.
      const actual = node.params.filter(p => !(p.type === "Identifier" && p.name === "this"));
      const offset = actual.length === 4 ? 1 : 0;
      const parameter = (index: number) => {
        const param = actual[index];
        return param?.type === "Identifier" ? parameters.bindings.get(param.name) : undefined;
      };
      if (actual.length <= 4) {
        apiParameters.set(id, { request: parameter(offset), response: parameter(offset + 1) });
        const request=parameter(offset)?.data, param=actual[offset];
        if(request&&param)securityParameters.push({node:request,owner:id,line:lineOf(param),column:(param.loc?.start.column??0)+1,entry:"route"});
      }
      const event=parameter(0)?.data, first=actual[0];
      if(event&&first)securityParameters.push({node:event,owner:id,line:lineOf(first),column:(first.loc?.start.column??0)+1,entry:"event"});
      for (const param of node.params) visit(param, parameters, id, node);
      // Body var bindings must not shadow default parameter initializers.
      const body = scopeOf(parameters, true);
      if (node.body.type === "BlockStatement") {
        if (!node.generator && node.body.body[node.body.body.length - 1]?.type === "ReturnStatement") explicitReturns.add(id);
        for (const statement of node.body.body) visit(statement, body, id, node.body);
      } else {
        explicitReturns.add(id);
        recordReturn(id, node.body, body);
        data.returned(node.body, body, id, node.body);
        visit(node.body, body, id, node);
      }
      if ("computed" in node && node.computed && "key" in node) visit(node.key, scope, caller, node);
      if ("decorators" in node) for (const decorator of node.decorators ?? []) visit(decorator, scope, caller, node);
      return;
    }
    if (node.type === "Identifier" && parent && isReferenced(node,parent)) {
      const member = (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") && parent.object === node;
      const method = member ? propertyName(parent.property, parent.computed) : undefined;
      const arrayLocal = parent.type === "ReturnStatement" ||
        parent.type === "ForOfStatement" && parent.right === node ||
        method !== undefined && (arrayNames.has(method) || ["length", "shift", "unshift"].includes(method));
      const directCall = (parent.type === "CallExpression" || parent.type === "OptionalCallExpression") &&
        parent.callee === node ? parent : undefined;
      const refUse = mediaRefAttachments.has(node) ? "attach" : method === "current" ? "current" : undefined;
      reads.push({name:node.name,scope,owner:caller,node,parent,grandparent,arrayLocal,directCall,refUse});
    }
    // JSX components are identifier references, including namespace/member
    // roots. Treat all JSX names conservatively as reads.
    if (node.type === "JSXIdentifier") {
      const hostTag = (parent?.type === "JSXOpeningElement" || parent?.type === "JSXClosingElement") &&
        parent.name === node && /^[a-z]/.test(node.name);
      const attribute = parent?.type === "JSXAttribute" && parent.name === node;
      reads.push({ name: node.name, scope, owner: caller, refUse: hostTag || attribute ? "syntax" : undefined });
    }
    if (node.type === "ImportDeclaration") {
      for (const spec of node.specifiers) {
        const isDb = node.source.value === "mongodb" && spec.type === "ImportSpecifier" && nameOf(spec.imported) === "Db";
        bindType(scope, spec.local.name, isDb);
      }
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
        const dispatch = decl.id.type === "ArrayPattern" && decl.id.elements[1]?.type === "Identifier"
          ? decl.id.elements[1] : undefined;
        const dataTargets: string[] = [];
        for (const name of patternNames(decl.id)) {
          const dataId = target.bindings.get(name)?.data ?? data.declaration(decl.id, caller, name, "binding");
          const binding: Binding = { data: dataId };
          if (node.kind === "const" && parent?.type === "ForOfStatement" && !parent.await && parent.left === node) {
            if (decl.id.type === "Identifier") binding.collectionItem = { node: parent.right, scope };
            if (decl.id.type === "ArrayPattern" && decl.id.elements.length === 2 &&
              decl.id.elements[1]?.type === "Identifier" && decl.id.elements[1].name === name)
              binding.collectionItem = { node: parent.right, scope, entry: true };
          }
          if (node.kind === "const" && decl.id.type === "Identifier" && init) {
            if (isFunction(init)) binding.value = { id: functionId(init, decl) };
            else binding.alias = { node: init, scope };
            if (init.type === "ArrayExpression") binding.arrayOwner = caller;
          }
          if (node.kind === "const" && decl.id.type === "ArrayPattern" && init?.type === "AwaitExpression") {
            const index = decl.id.elements.findIndex(element => element?.type === "Identifier" && element.name === name);
            if (index >= 0) binding.tuple = { init, index, scope };
          }
          if (node.kind === "const" && dispatch?.name === name && init?.type === "CallExpression") {
            binding.actionState = { call: init, scope };
            binding.reactDispatch = { call: init, scope };
          }
          if (node.kind === "const" && scope !== root && dispatch && decl.id.type === "ArrayPattern" &&
            decl.id.elements.length === 2 && decl.id.elements[0]?.type === "Identifier" &&
            decl.id.elements[0].name === name && init?.type === "CallExpression" &&
            init.arguments.length === 1 && init.arguments[0].type === "NullLiteral") {
            binding.reactState = { call: init, scope, setter: dispatch.name };
          }
          if (node.kind === "const" && init && decl.id.type === "ObjectPattern") {
            const field = decl.id.properties.find(p => p.type === "ObjectProperty" &&
              !p.computed && p.value.type === "Identifier" && p.value.name === name);
            if (field?.type === "ObjectProperty") {
              const key = propertyName(field.key, false);
              if (key) binding.fieldAlias = { node: init, scope, name: key };
            }
          }
          bind(target, name, binding);
          const alias = decl.id.type === "Identifier" ? receiverAlias(init) : undefined;
          if (alias) receiverAliases.push({ left: name, right: alias, scope });
          if(binding.value&&"id" in binding.value&&init)candidate(name,init,target,binding);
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
    if (node.type === "TSInterfaceDeclaration" || node.type === "TSTypeAliasDeclaration")
      bindType(scope, node.id.name, false);
    if (node.type === "ClassDeclaration" && node.id) {
      bind(scope, node.id.name);
      bindType(scope, node.id.name, false);
    }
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
    if (node.type === "AssignmentExpression" && node.left.type === "MemberExpression")
      memberAssignments.push({ node, scope });
    if (node.type === "AssignmentExpression" && unwrap(node.left).type === "Identifier")
      data.assignment(unwrap(node.left) as t.Identifier, node.right, scope, caller, node, node.operator);
    if (node.type === "AssignmentExpression" && node.operator === "=") {
      const left = unwrap(node.left), right = unwrap(node.right);
      const alias = left.type === "Identifier" ? receiverAlias(right) : undefined;
      if (left.type === "Identifier" && alias) receiverAliases.push({ left: left.name, right: alias, scope });
    }
    if (node.type === "ReturnStatement") {
      recordReturn(caller, node.argument, scope);
      if (node.argument) data.returned(node.argument, scope, caller, node);
    }
    if(node.type==="JSXOpeningElement" && node.name.type==="JSXIdentifier" && ["form","button","input"].includes(node.name.name))forms.push({node,scope,caller});
    if(node.type==="JSXOpeningElement" && (node.name.type==="JSXMemberExpression" ||
        node.name.type==="JSXIdentifier" && /^[A-Z_$]/.test(node.name.name))) renders.push({caller,node,scope});
    if (node.type === "JSXAttribute" && parent?.type === "JSXOpeningElement" &&
        parent.name.type === "JSXIdentifier" && /^[a-z]/.test(parent.name.name) && !parent.name.name.includes("-"))
      jsxHandlers.push({ node, scope });
    if (node.type === "AssignmentExpression" || node.type === "UpdateExpression" ||
        node.type === "ForInStatement" || node.type === "ForOfStatement") {
      const target = node.type === "UpdateExpression" ? node.argument : node.left;
      for (const name of patternNames(target)) writes.push({ name, scope });
      if (target.type === "MemberExpression" || target.type === "OptionalMemberExpression") {
        const property = propertyName(target.property, target.computed);
        const contentAssignment = node.type === "AssignmentExpression" && node.operator === "=" &&
          property !== undefined && ["innerHTML", "className", "alt", "title"].includes(property);
        receiverWrites.push({ node: target.object, scope, property, contentAssignment });
      }
    }
    if (node.type === "UnaryExpression" && node.operator === "delete") {
      const target = unwrap(node.argument);
      if (target.type === "MemberExpression" || target.type === "OptionalMemberExpression")
        receiverWrites.push({ node: target.object, scope, property: propertyName(target.property, target.computed) });
    }
    if (node.type === "WithStatement") unsafe = true;
    if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression")
      apiMembers.push({ caller, node, scope });
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      if (node.callee.type === "Identifier" && node.callee.name === "eval") unsafe = true;
      pending.push({ caller, node, scope });
      data.call(node, scope, caller);
    }
    for (const child of children(node)) visit(child, scope, caller, node, parent);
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
  // React passes previous state to the action when a form dispatches it.
  // Resolve that action only for forms, where the implicit argument positions
  // do not have to be modeled as an ordinary JavaScript call.
  function actionStateReference(expression: t.Node, scope: Scope): Reference | undefined {
    const identifier = unwrap(expression);
    if (identifier.type !== "Identifier") return;
    const binding = lookup(scope, identifier.name);
    if (!binding?.actionState || binding.written) return;
    const { call, scope: declarationScope } = binding.actionState;
    const callee = unwrap(call.callee);
    const hook = reference(callee, declarationScope);
    const namedImport = hook && "source" in hook && hook.source === "react" && hook.name === "useActionState";
    const receiver = callee.type === "MemberExpression" &&
      propertyName(callee.property, callee.computed) === "useActionState"
      ? reference(callee.object, declarationScope) : undefined;
    const defaultImport = receiver && "source" in receiver && receiver.source === "react" && receiver.name === "default";
    const action = call.arguments[0];
    if ((namedImport || defaultImport) && action) return reference(action, declarationScope);
  }
  const entries: EntryFact[] = [];
  const addEntry = (kind: EntryFact["kind"], label: string, node: t.Node, targets: EntryFact["targets"], api?: ApiRouteRegistration) =>
    entries.push({ kind, label, line: lineOf(node), column: (node.loc?.start.column ?? 0) + 1, targets, ...(api ? { api } : {}) });
  const api: ApiRouteFacts = { handlers: [], mounts: [], exports: [] };
  // Recognize only immutable receivers constructed by an exact Express ESM
  // import. Arbitrary objects named router/app are not framework evidence.
  function expressReceiver(node: t.Node, scope: Scope, seen = new Set<Binding>()): Binding | undefined {
    node = unwrap(node);
    if (node.type !== "Identifier") return;
    const binding = lookup(scope, node.name);
    if (!binding?.alias || binding.written || seen.has(binding) || seen.size >= 128) return;
    seen.add(binding);
    const init = unwrap(binding.alias.node);
    if (init.type === "Identifier") return expressReceiver(init, binding.alias.scope, seen);
    if (init.type !== "CallExpression") return;
    const factory = reference(init.callee, binding.alias.scope);
    if (factory && "source" in factory && factory.source === "express" &&
        (factory.name === "default" || factory.name === "Router")) return binding;
    if (init.callee.type === "MemberExpression" && !init.callee.computed &&
        init.callee.property.type === "Identifier" && init.callee.property.name === "Router") {
      const owner = reference(init.callee.object, binding.alias.scope);
      if (owner && "source" in owner && owner.source === "express" && owner.name === "default") return binding;
    }
    return undefined;
  }
  // Browser event registration on unshadowed window/document or an immutable
  // element reference returned by a direct document query. Do not infer an
  // event source merely from a variable or custom object's method name.
  const globalDomWrites = new Set(writes.filter(w => !lookup(w.scope, w.name)).map(w => w.name));
  function domReceiver(node: t.Node, scope: Scope, seen = new Set<Binding>()): string | Binding | undefined {
    node = unwrap(node);
    if (node.type !== "Identifier") return;
    const binding = lookup(scope, node.name);
    if (!binding) return ["document", "window"].includes(node.name) && !globalDomWrites.has(node.name) ? node.name : undefined;
    if (!binding.alias || binding.written || seen.has(binding) || seen.size >= 128) return;
    seen.add(binding);
    const init = unwrap(binding.alias.node);
    if (init.type === "Identifier") return domReceiver(init, binding.alias.scope, seen);
    if (init.type !== "CallExpression" || init.callee.type !== "MemberExpression" ||
        init.callee.computed || init.callee.property.type !== "Identifier" ||
        !["getElementById", "querySelector"].includes(init.callee.property.name)) return;
    return domReceiver(init.callee.object, binding.alias.scope, seen) === "document" ? binding : undefined;
  }
  if (!unsafe) {
    const invalidReceivers = new Set(receiverWrites.map(w => expressReceiver(w.node, w.scope)).filter(Boolean));
    function routerInfo(binding: Binding): ApiRouter {
      const init = unwrap(binding.alias!.node);
      const callee = init.type === "CallExpression" ? reference(init.callee, binding.alias!.scope) : undefined;
      return { id: path + ":router:" + init.start,
        kind: callee && "source" in callee && callee.name === "default" ? "app" : "router" };
    }
    function routerRef(node: t.Node, scope: Scope): ApiRouterRef | undefined {
      const local = expressReceiver(node, scope);
      if (local) return invalidReceivers.has(local) ? undefined : { id: routerInfo(local).id };
      const ref = reference(node, scope);
      return ref && "source" in ref ? ref : undefined;
    }
    function literal(node: t.Node | null | undefined): string | undefined {
      if (node?.type === "StringLiteral") return node.value;
      if (node?.type === "TemplateLiteral" && !node.expressions.length) return node.quasis[0]?.value.cooked ?? undefined;
    }
    for (const { node, scope } of pending) {
      if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression" ||
          node.callee.computed || node.callee.property.type !== "Identifier") continue;
      const method = node.callee.property.name;
      let receiver = expressReceiver(node.callee.object, scope);
      let route = node.arguments[0];
      let targets = node.arguments.slice(1);
      // Explicit chained route builder: app.route("/path").get(handler).
      // Do not guess aliases of route builders or arbitrary method chains.
      const builder = node.callee.object;
      if (!receiver && builder.type === "CallExpression" && builder.callee.type === "MemberExpression" &&
          !builder.callee.computed && builder.callee.property.type === "Identifier" && builder.callee.property.name === "route") {
        receiver = expressReceiver(builder.callee.object, scope);
        route = builder.arguments[0]; targets = node.arguments;
      }
      if (!receiver || invalidReceivers.has(receiver)) continue;
      const router = routerInfo(receiver);
      if (method === "use" && builder.type !== "CallExpression") {
        const first = node.arguments[0];
        const prefix = literal(first);
        const mountPath = prefix === undefined ? "/" : safeApiPattern(prefix);
        if (!mountPath || (prefix === undefined && node.arguments.length !== 1)) continue;
        for (const arg of prefix === undefined ? node.arguments : node.arguments.slice(1)) {
          const child = routerRef(arg, scope);
          if (child) api.mounts.push({ parent: router, child, prefix: mountPath, line: lineOf(node) });
        }
        continue;
      }
      if (!HTTP_METHODS.includes(method.toUpperCase() as ApiRouteRegistration["method"]) || method !== method.toLowerCase() ||
          !targets.length || !route || route.type === "SpreadElement" || route.type === "ArgumentPlaceholder") continue;
      const registration: ApiRouteRegistration = { method: method.toUpperCase() as ApiRouteRegistration["method"],
        pattern: safeApiPattern(literal(route)), router };
      addEntry("route", "Express " + method.toUpperCase(), node, targets.map((arg, i) => ({
        target: arg.type === "SpreadElement" || arg.type === "ArgumentPlaceholder" ? undefined : reference(arg, scope),
        label: "handler " + (i + 1),
      })), registration);
    }
    // Explicit ESM router exports; an imported function or unrelated object
    // is never treated as a router unless its defining export is proven.
    for (const statement of program.body) {
      if (statement.type === "ExportDefaultDeclaration") {
        const router = routerRef(statement.declaration, root);
        if (router) api.exports.push({ name: "default", router });
      } else if (statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type") {
        if (statement.declaration?.type === "VariableDeclaration") for (const d of statement.declaration.declarations) {
          if (d.id.type !== "Identifier") continue;
          const router = routerRef(d.id, root);
          if (router) api.exports.push({ name: d.id.name, router });
        }
        for (const spec of statement.specifiers) if (spec.type === "ExportSpecifier" && spec.exportKind !== "type") {
          const router = statement.source ? { source: statement.source.value, name: nameOf(spec.local) } : routerRef(spec.local, root);
          if (router) api.exports.push({ name: nameOf(spec.exported), router });
        }
      }
    }

    function parameterBinding(node: t.Node, scope: Scope, seen = new Set<Binding>()): Binding | undefined {
      node = unwrap(node);
      if (node.type !== "Identifier") return;
      const binding = lookup(scope, node.name);
      if (!binding || binding.written || seen.has(binding) || seen.size >= 128) return;
      if (binding.alias) { seen.add(binding); return parameterBinding(binding.alias.node, binding.alias.scope, seen); }
      return binding;
    }
    const invalidParameters = new Set(receiverWrites.map(w => parameterBinding(w.node, w.scope)).filter(Boolean));
    const access = (node: t.MemberExpression | t.OptionalMemberExpression) => safeApiName(
      !node.computed && node.property.type === "Identifier" ? node.property.name :
        node.computed && node.property.type === "StringLiteral" ? node.property.value : undefined);
    const requestLocations = new Map<string, ApiRequestLocation>([["params","path"],["query","query"],["body","body"],
      ["headers","header"],["cookies","cookie"],["signedCookies","cookie"],["file","file"],["files","file"]]);
    const handlerFacts = new Map<string, ApiHandlerEvidence>();
    const handler = (id: string) => {
      let facts = handlerFacts.get(id);
      if (!facts) { facts = { id, request: [], responses: [] }; handlerFacts.set(id, facts); }
      return facts;
    };
    const matches = (node: t.Node, scope: Scope, binding?: Binding) => !!binding && !invalidParameters.has(binding) &&
      parameterBinding(node, scope) === binding;
    for (const { caller, node, scope } of apiMembers) {
      const params = apiParameters.get(caller);
      if (!params?.request) continue;
      let location: ApiRequestLocation | undefined, name: string | undefined;
      if (matches(node.object, scope, params.request)) location = requestLocations.get(access(node) ?? "");
      else if ((node.object.type === "MemberExpression" || node.object.type === "OptionalMemberExpression") &&
          matches(node.object.object, scope, params.request)) {
        location = requestLocations.get(access(node.object) ?? "");
        name = access(node);
      }
      if (location) handler(caller).request.push({ location, name, line: lineOf(node) });
    }
    const statusCode = (node: t.Node | undefined) => node?.type === "NumericLiteral" &&
      Number.isInteger(node.value) && node.value >= 100 && node.value <= 599 ? String(node.value) : undefined;
    function responseReceiver(node: t.Node, scope: Scope, response: Binding | undefined, depth = 0): { status?: string } | undefined {
      if (matches(node, scope, response)) return {};
      if (depth > 8 || node.type !== "CallExpression" || node.callee.type !== "MemberExpression" || access(node.callee) !== "status") return;
      const parent = responseReceiver(node.callee.object, scope, response, depth + 1);
      return parent ? { status: statusCode(node.arguments[0]) } : undefined;
    }
    const valueType = (node: t.Node | undefined): string | undefined => {
      switch (node?.type) {
        case "StringLiteral": case "TemplateLiteral": return "string";
        case "NumericLiteral": return "number";
        case "BooleanLiteral": return "boolean";
        case "NullLiteral": return "null";
        case "ArrayExpression": return "array";
        case "ObjectExpression": return "object";
      }
    };
    for (const { caller, node, scope } of pending) {
      const params = apiParameters.get(caller);
      if (!params || (node.callee.type !== "MemberExpression" && node.callee.type !== "OptionalMemberExpression")) continue;
      const method = access(node.callee);
      if (method && ["get","header"].includes(method) && matches(node.callee.object, scope, params.request)) {
        const name = safeApiName(literal(node.arguments[0]));
        if (name) handler(caller).request.push({ location: "header", name, line: lineOf(node) });
      }
      const receiver=node.callee.object;
      if(method && ["json","formData","text","arrayBuffer","blob"].includes(method) && matches(receiver,scope,params.request))
        handler(caller).request.push({location:"body",type:method,line:lineOf(node)});
      if(method==="get" && receiver.type==="MemberExpression" && access(receiver)==="searchParams" &&
        receiver.object.type==="MemberExpression" && access(receiver.object)==="nextUrl" &&
        matches(receiver.object.object,scope,params.request)){
        const name=safeApiName(literal(node.arguments[0]));
        if(name)handler(caller).request.push({location:"query",name,line:lineOf(node)});
      }
      const origin=reference(receiver,scope);
      const webResponse=method==="json" && (receiver.type==="Identifier" && receiver.name==="Response" && !lookup(scope,"Response") ||
        origin && "source" in origin && origin.source==="next/server" && origin.name==="NextResponse");
      const options=node.arguments[1];
      const status=options?.type==="ObjectExpression"?options.properties.find(p=>p.type==="ObjectProperty" && !p.computed && p.key.type==="Identifier" && p.key.name==="status"):undefined;
      const response = webResponse ? {status:status?.type==="ObjectProperty"?statusCode(status.value):undefined} :
        responseReceiver(receiver, scope, params.response);
      if (!response || !method || !["json","send","sendStatus","end","redirect","render"].includes(method)) continue;
      const arg = node.arguments[0];
      const result: ApiResponseEvidence = { method, status: method === "sendStatus" ? statusCode(arg) : response.status, line: lineOf(node) };
      if (method === "json" || method === "send") {
        result.type = valueType(arg);
        if (arg?.type === "ObjectExpression") result.fields = arg.properties.flatMap(prop => {
          if (prop.type !== "ObjectProperty" || prop.computed) return [];
          const name = safeApiName(prop.key.type === "Identifier" ? prop.key.name : prop.key.type === "StringLiteral" ? prop.key.value : undefined);
          return name ? [{ name, type: valueType(prop.value) }] : [];
        });
      }
      handler(caller).responses.push(result);
    }
    for (const facts of handlerFacts.values()) {
      const specific = new Set(facts.request.filter(r => r.name).map(r => r.location));
      const unique = new Map<string, typeof facts.request[number]>();
      for (const entry of facts.request) {
        if (!entry.name && specific.has(entry.location)) continue;
        const key = JSON.stringify([entry.location, entry.name]);
        if (!unique.has(key)) unique.set(key, entry);
      }
      facts.request = [...unique.values()];
      api.handlers.push(facts);
    }
    const invalidDom = new Set(receiverWrites.map(w => domReceiver(w.node, w.scope)).filter(Boolean));
    const browserEvents = new Set(["submit", "click", "change", "input", "reset", "keydown", "keyup",
      "pointerdown", "pointerup", "focus", "blur", "DOMContentLoaded", "load", "dragstart", "drop", "dblclick"]);
    for (const { node, scope } of pending) {
      const callee = node.callee;
      if ((callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") ||
          callee.computed || callee.property.type !== "Identifier" || callee.property.name !== "addEventListener") continue;
      const receiver = domReceiver(callee.object, scope);
      if (!receiver || invalidDom.has(receiver)) continue;
      const [event, handler] = node.arguments;
      if (event?.type !== "StringLiteral" || !browserEvents.has(event.value) || !handler) continue;
      const target = reference(handler, scope);
      if (target) domCallbacks.set(node, target);
      addEntry("dom", "DOM " + event.value, node, [{ target, label: "event handler" }]);
    }
    for(const {node,scope,caller} of forms){
      const attrs=new Map(node.attributes.flatMap(a=>a.type==="JSXAttribute" && a.name.type==="JSXIdentifier"?[[a.name.name,a] as const]:[]));
      const attr=attrs.get(node.name.type==="JSXIdentifier"&&node.name.name==="form"?"action":"formAction");
      if(!attr)continue;
      const v=attr.value?.type==="JSXExpressionContainer"?attr.value.expression:attr.value;
      if(!v)continue;
      const url=safeApiPattern(literal(v));
      if(url){
        const method=literal((attrs.get("method")??attrs.get("formMethod"))?.value)?.toUpperCase()??"GET";
        if(method==="GET"||method==="POST")webSteps.push({owner:caller,path,line:lineOf(attr),method,url,form:true});
      }else{
        const target=reference(v,scope) ?? actionStateReference(v,scope);
        if(target)addEntry("jsx","Form action",attr,[{target,label:"submit"}]);
      }
    }
    for(const {caller,node,scope} of pending){
      if(node.callee.type==="Identifier"&&node.callee.name==="fetch"&&!lookup(scope,"fetch")){
        const url=safeApiPattern(literal(node.arguments[0]));
        const options=node.arguments[1];
        if(!url || options && options.type!=="ObjectExpression")continue;
        let method:string|undefined="GET";
        for(const prop of options?.properties??[]){
          if(prop.type!=="ObjectProperty"||prop.computed)method=undefined;
          else if(propertyName(prop.key,false)==="method")method=literal(prop.value)?.toUpperCase();
        }
        if(method && HTTP_METHODS.includes(method as HttpMethod))webSteps.push({owner:caller,path,line:lineOf(node),method,url});
      }
      if(node.callee.type!=="MemberExpression"||node.callee.computed)continue;
      const op=access(node.callee);
      if(!op||!["create","createMany","findFirst","findUnique","findMany","findOne","findById","update","updateMany","delete","deleteMany","upsert","insert","select","query","execute","save"].includes(op))continue;
      const object=node.callee.object;
      const root=object.type==="MemberExpression"?object.object:object;
      if(root.type!=="Identifier")continue;
      const binding=lookup(scope,root.name);
      if(!binding||binding.written)continue;
      const imported=binding.value && "source" in binding.value?binding.value.source:"";
      const init=binding.alias?.node;
      const factory=init?.type==="NewExpression"?reference(init.callee,scope):undefined;
      const prisma=factory && "source" in factory && factory.source==="@prisma/client" && factory.name==="PrismaClient";
      if(!prisma && !/(^|[/.-])(db|database|prisma|models?|mongoose|drizzle|postgres|pg|mysql2)([/.-]|$)/i.test(imported))continue;
      const model=object.type==="MemberExpression"?access(object):undefined;
      webSteps.push({owner:caller,path,line:lineOf(node),method:op,database:[root.name,model,op].filter(Boolean).join(".")});
    }
    const events = new Set(["onClick", "onSubmit", "onChange", "onInput", "onReset", "onKeyDown", "onKeyUp",
      "onPointerDown", "onPointerUp", "onFocus", "onBlur", "onDoubleClick", "onDragStart", "onDrop"]);
    for (const { node, scope } of jsxHandlers) {
      if (node.name.type !== "JSXIdentifier" || !events.has(node.name.name) ||
          node.value?.type !== "JSXExpressionContainer" || node.value.expression.type === "JSXEmptyExpression") continue;
      addEntry("jsx", "JSX " + node.name.name, node, [{ target: reference(node.value.expression, scope), label: "event handler" }]);
    }
  }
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
  if (!unsafe) {
    const exportTargets = new Map(exports.map(e => [e.name, e.target]));
    for (const statement of program.body) {
      if (statement.type === "ExportDefaultDeclaration") {
        const target = exportTargets.get("default");
        if (target) addEntry("export", "Export default", statement, [{ target, label: "exported entry" }]);
      } else if (statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type") {
        const decl = statement.declaration;
        const names = decl?.type === "FunctionDeclaration" && decl.id ? [decl.id.name] :
          decl?.type === "VariableDeclaration" ? decl.declarations.flatMap(d => patternNames(d.id)) : [];
        for (const spec of statement.specifiers)
          if (spec.type === "ExportSpecifier" && spec.exportKind !== "type") names.push(nameOf(spec.exported));
        for (const name of names) {
          const target = exportTargets.get(name);
          if (target) addEntry("export", "Export " + (/^[A-Za-z_$][\w$]*$/.test(name) ? name : "(named)"),
            statement, [{ target, label: "exported entry" }]);
        }
      }
    }
  }
  if(!unsafe){
    const actions=new Set(inlineActions.keys());
    if(serverModule)for(const item of exports)if(item.target && "id" in item.target && asyncIds.has(item.target.id))actions.add(item.target.id);
    for(const fn of functions)if(actions.has(fn.id)){
      fn.serverAction=true;
      const entry=entries.find(e=>e.kind==="export"&&e.targets.some(t=>t.target&&"id" in t.target&&t.target.id===fn.id));
      if(entry)entry.label="Server action "+fn.name;
      else addEntry("jsx","Server action "+fn.name,inlineActions.get(fn.id)!,[{target:{id:fn.id},label:"server action"}]);
    }
  }
  const referenced = new Set<Binding>();
  const escapingArrays = new Set<Binding>();
  const escapedFunctions = new Set<string>();
  const directRuntimeCalls = new Map<string, { node: t.CallExpression | t.OptionalCallExpression; scope: Scope }[]>();
  for (const read of reads) {
    const binding = lookup(read.scope, read.name);
    if (!binding) continue;
    referenced.add(binding);
    if (binding.arrayOwner && (read.owner !== binding.arrayOwner || !read.arrayLocal)) escapingArrays.add(binding);
    if (!binding.value || !("id" in binding.value)) continue;
    const id = binding.value.id;
    if (!read.directCall || binding.written) {
      escapedFunctions.add(id);
      continue;
    }
    const uses = directRuntimeCalls.get(id) ?? [];
    uses.push({ node: read.directCall, scope: read.scope });
    directRuntimeCalls.set(id, uses);
  }
  const exportedIds = new Set(exports.flatMap(e=>e.target&&"id" in e.target?[e.target.id]:[]));
  const unused:DeadSite[] = [];
  if(!unsafe) for(const c of candidates) {
    if(c.scope.bindings.get(c.name)!==c.binding||c.binding.written||referenced.has(c.binding)||
      (c.binding.value&&"id" in c.binding.value&&exportedIds.has(c.binding.value.id)))continue;
    unused.push(babelSite(c.node,"unused-function",c.name,
      "No lexical value reference found in the parsed module. Indirect or external use may still exist."));
  }
  const deadCode = {...deadFacts("Babel AST + lexical bindings",[...babelUnreachable(program),...unused]),...moduleUses(program),
    ...(unsafe?{reason:"Dynamic scope (eval/with): unused local function checks suppressed."}:{})};
  const dependencyFacts=collectDependencyFacts(program,path);
  const globalRequireWritten=writes.some(w=>w.name==="require"&&!lookup(w.scope,w.name));
  for(const {node,scope} of pending){
    if(node.callee.type!=="Identifier"||node.callee.name!=="require")continue;
    if(lookup(scope,"require")||unsafe||globalRequireWritten){dependencyFacts.excludedRequire++;continue;}
    const source=literalModule(node.arguments[0]);
    if(source===undefined)dependencyFacts.unknownDynamic++;
    else dependencyFacts.sites.push(dependencySite(node,source,/\.d\.(?:ts|mts|cts)$/i.test(path)?"type":"require"));
  }
  const global=(name:string,scope:Scope)=>!lookup(scope,name)&&!globalDomWrites.has(name);
  function origin(node:t.Node,scope:Scope,seen=new Set<Binding>(),depth=0):ApiOrigin|undefined{
    if(depth>24)return;
    node=unwrap(node);
    if(node.type==="Identifier"){
      const binding=lookup(scope,node.name);
      if(!binding||binding.written||seen.has(binding))return;
      if(binding.value&&"source" in binding.value)return {module:binding.value.source,api:binding.value.name};
      if(binding.value&&"namespace" in binding.value)return {module:binding.value.namespace,api:"*"};
      if(binding.alias){seen.add(binding);return origin(binding.alias.node,binding.alias.scope,seen,depth+1);}
    }else if(node.type==="AwaitExpression")return origin(node.argument,scope,seen,depth+1);
    else if(node.type==="MemberExpression"||node.type==="OptionalMemberExpression"){
      const name=propertyName(node.property,node.computed),o=origin(node.object,scope,seen,depth+1);
      if(o&&name)return {module:o.module,api:o.api+"."+name};
    }else if(node.type==="CallExpression"||node.type==="NewExpression"){
      if(node.type==="CallExpression"&&node.callee.type==="Identifier"&&node.callee.name==="require"&&global("require",scope)){
        const module=securityLiteral(node.arguments[0]);if(module)return {module,api:"*"};
      }
      const o=origin(node.callee,scope,seen,depth+1);
      if(o)return {module:o.module,api:o.api+"()"};
    }
  }
  function securityParameter(node:t.Node,scope:Scope,owner:string,kind:"request"|"response",seen=new Set<Binding>()):boolean{
    node=unwrap(node);
    if(node.type!=="Identifier")return false;
    const b=lookup(scope,node.name);
    if(!b||b.written||seen.has(b)||seen.size>=128)return false;
    if(b.alias){seen.add(b);return securityParameter(b.alias.node,b.alias.scope,owner,kind,seen);}
    return b===apiParameters.get(owner)?.[kind];
  }
  const securityFacts=security.finish({global,origin:(node,scope)=>unsafe?undefined:origin(node,scope),parameter:securityParameter,
    anchor:(node,scope,owner)=>data.securityAnchor(node,scope,owner),
    transform:(input,call,scope,owner)=>data.securityTransform(input,call,scope,owner),
    domElement:(node,scope)=>typeof domReceiver(node,scope)==="object"},unsafe,securityParameters);
  const renderCalls=renders.flatMap(({caller,node,scope})=>{
    const name=node.name;
    let target:Reference|undefined;
    if(name.type==="JSXIdentifier")target=reference({type:"Identifier",name:name.name},scope);
    if(!unsafe && name.type==="JSXMemberExpression" && name.object.type==="JSXIdentifier"){
      const binding=value({type:"Identifier",name:name.object.name},scope);
      if(binding && "namespace" in binding)target={source:binding.namespace,name:name.property.name};
    }
    return target?[{caller,target,line:lineOf(node),column:(node.loc?.start.column??0)+1,render:true}]:[];
  });
  const reactCallbacks = new Set(["startTransition", "useEffect", "useLayoutEffect", "useInsertionEffect", "useMemo"]);
  for (const { node, scope } of pending) {
    const callee = unwrap(node.callee);
    if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") continue;
    const receiver = unwrap(callee.object);
    if (receiver.type !== "Identifier" || !global(receiver.name, scope)) continue;
    const method = propertyName(callee.property, callee.computed);
    const mutates = receiver.name === "Object" && (method === "assign" || method === "defineProperties") ||
      (receiver.name === "Object" || receiver.name === "Reflect") &&
      (method === "defineProperty" || method === "setPrototypeOf") ||
      receiver.name === "Reflect" && (method === "set" || method === "deleteProperty");
    const target = node.arguments[0];
    const key = node.arguments[1];
    const property = method !== "assign" && method !== "defineProperties" && method !== "setPrototypeOf" &&
      key?.type === "StringLiteral" ? key.value : undefined;
    if (mutates && target) receiverWrites.push({ node: target, scope, property });
  }
  // An assignment through any known alias invalidates the array-method
  // assumption for the whole alias set, regardless of source order.
  const relatedBindings = new Map<Binding, Set<Binding>>();
  for (const alias of receiverAliases) {
    const left = lookup(alias.scope, alias.left), right = lookup(alias.scope, alias.right);
    if (!left || !right || left === right) continue;
    for (const [from, to] of [[left, right], [right, left]]) {
      const neighbors = relatedBindings.get(from) ?? new Set<Binding>();
      neighbors.add(to);
      relatedBindings.set(from, neighbors);
    }
  }
  function changedReceivers(ignoreContentAssignment = false) {
    const modified = new Set(receiverWrites.flatMap(({ node, scope, contentAssignment }) => {
      if (ignoreContentAssignment && contentAssignment) return [];
      const receiver = unwrap(node);
      const binding = receiver.type === "Identifier" ? lookup(scope, receiver.name) : undefined;
      return binding ? [binding] : [];
    }));
    const queue = [...modified];
    for (let i = 0; i < queue.length; i++) {
      for (const binding of relatedBindings.get(queue[i]) ?? []) {
        if (modified.has(binding)) continue;
        modified.add(binding);
        queue.push(binding);
      }
    }
    return modified;
  }
  const modifiedReceivers = changedReceivers();
  // Assigning ordinary DOM attributes or markup preserves the receiver's interface.
  const modifiedRuntimeReceivers = receiverWrites.some(write => write.contentAssignment) ? changedReceivers(true) : modifiedReceivers;
  const promiseMethods = new Set(["then", "catch", "finally"]);
  const runtimeCallbacks = new Set(["setTimeout", "setInterval", "queueMicrotask", "requestAnimationFrame"]);
  function receiverKind(node: t.Node, scope: Scope, depth = 0): ReceiverOrigin {
    if (unsafe || depth >= 16) return "unknown";
    const receiver = unwrap(node);
    switch (receiver.type) {
      case "Identifier": {
        const binding = lookup(scope, receiver.name);
        if (binding?.written || (binding && modifiedReceivers.has(binding))) return "unknown";
        if (binding?.value && ("source" in binding.value || "namespace" in binding.value)) return "imported";
        if (binding?.alias) return receiverKind(binding.alias.node, binding.alias.scope, depth + 1);
        return runtimeReceivers.has(receiver.name) && global(receiver.name, scope) ? "runtime" : "unknown";
      }
      case "CallExpression": case "OptionalCallExpression": return "call";
      case "NewExpression": return "constructor";
      case "AwaitExpression": return "awaited";
      case "ImportExpression": return "dynamicImport";
      case "MemberExpression": case "OptionalMemberExpression":
        return "property";
      case "ArrayExpression": case "ObjectExpression": case "StringLiteral": case "TemplateLiteral":
      case "RegExpLiteral": case "NumericLiteral": case "BooleanLiteral": case "BigIntLiteral":
        return "literal";
      default:
        return "unknown";
    }
  }
  const globalObjects = new Set(["globalThis", "window", "global"]);
  function intrinsicWriteRoot(node: t.Node, scope: Scope, depth = 0): string | undefined {
    if (depth >= 16) return;
    const receiver = unwrap(node);
    if (receiver.type === "MemberExpression" || receiver.type === "OptionalMemberExpression") {
      const root = intrinsicWriteRoot(receiver.object, scope, depth + 1);
      return root && globalObjects.has(root) ? propertyName(receiver.property, receiver.computed) ?? root : root;
    }
    if (receiver.type !== "Identifier") return;
    const binding = lookup(scope, receiver.name);
    if (!binding) return receiver.name;
    const imported = binding.value && ("source" in binding.value ? binding.value.source :
      "namespace" in binding.value ? binding.value.namespace : undefined);
    if (imported === "mongodb") return "import:mongodb";
    if (imported === "crypto" || imported === "node:crypto") return "import:crypto";
    if (imported === "buffer" || imported === "node:buffer") return "import:buffer";
    if (imported === "react") return "import:react";
    if (imported === "next/server" || imported === "next/headers") return "import:" + imported;
    if (binding.alias) return intrinsicWriteRoot(binding.alias.node, binding.alias.scope, depth + 1);
  }
  const writtenIntrinsics = new Set(receiverWrites.map(({ node, scope, property }) => {
    const root = intrinsicWriteRoot(node, scope);
    return root && globalObjects.has(root) ? property ?? root : root;
  }));
  const intrinsicIntact = (name: string) => !writtenIntrinsics.has(name) &&
    !writtenIntrinsics.has("globalThis") && !writtenIntrinsics.has("window") && !writtenIntrinsics.has("global");
  function isArrayFactory(callee: t.Node, scope: Scope): boolean {
    if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return false;
    const name = callee.object.name;
    if (!global(name, scope) || !intrinsicIntact(name)) return false;
    const method = propertyName(callee.property, callee.computed);
    return name === "Array" && (method === "from" || method === "of") ||
      name === "Object" && (method === "entries" || method === "keys" || method === "values");
  }
  // Follow only immutable aliases whose receiver properties have no known writes.
  function originOf(node: t.Node, scope: Scope, depth = 0, rejectEscapedArray = false, modified = modifiedReceivers): { node: t.Node; scope: Scope } | undefined {
    if (depth >= 16) return;
    node = unwrap(node);
    if (node.type === "Identifier") {
      const binding = lookup(scope, node.name);
      if (binding?.written || (binding && (modified.has(binding) ||
        rejectEscapedArray && escapingArrays.has(binding)))) return;
      if (binding?.alias) return originOf(binding.alias.node, binding.alias.scope, depth + 1, rejectEscapedArray, modified);
    }
    return { node, scope };
  }
  const callNode = (node: t.Node): node is t.CallExpression | t.OptionalCallExpression =>
    node.type === "CallExpression" || node.type === "OptionalCallExpression";
  const memberNode = (node: t.Node): node is t.MemberExpression | t.OptionalMemberExpression =>
    node.type === "MemberExpression" || node.type === "OptionalMemberExpression";
  const native = (node: t.Node, scope: Scope, name: string) =>
    node.type === "Identifier" && node.name === name && global(name, scope) && intrinsicIntact(name);
  const nativeConstructor = (node: t.Node, scope: Scope, name: string) => {
    const origin = originOf(node, scope);
    return origin?.node.type === "NewExpression" && native(unwrap(origin.node.callee), origin.scope, name)
      ? { node: origin.node, scope: origin.scope } : undefined;
  };
  function isStringValue(node: t.Node, scope: Scope): boolean {
    const origin = originOf(node, scope);
    if (!origin) return false;
    node = origin.node;
    scope = origin.scope;
    if (node.type === "StringLiteral" || node.type === "TemplateLiteral") return true;
    if (callNode(node)) return native(unwrap(node.callee), scope, "String");
    return memberNode(node) && propertyName(node.property, node.computed) === "pathname" &&
      !!nativeConstructor(node.object, scope, "URL");
  }
  function guardedString(node: t.Identifier, scope: Scope) {
    const binding = lookup(scope, node.name);
    return !!binding && !binding.written && stringGuards.some(({ scope: testScope, branch, identifier }) =>
      identifier === node.name && lookup(testScope, identifier) === binding &&
      node.start != null && node.end != null && branch.start != null && branch.end != null &&
      branch.start <= node.start && node.end <= branch.end);
  }
  function knownStringPattern(node: t.Node | undefined, scope: Scope) {
    if (!node) return "missing";
    const value = originOf(node, scope)?.node;
    if (value?.type === "StringLiteral" || value?.type === "TemplateLiteral") return "literal";
    if (value?.type === "RegExpLiteral" && intrinsicIntact("RegExp")) return "regex";
  }
  function jsonStringArgument(node: t.Node, scope: Scope): boolean {
    const origin = originOf(node, scope)?.node;
    if (origin?.type === "ArrayExpression" || origin?.type === "StringLiteral" ||
      origin?.type === "NumericLiteral" || origin?.type === "BooleanLiteral" || origin?.type === "NullLiteral") return true;
    return origin?.type === "ObjectExpression" && origin.properties.every(property =>
      property.type === "ObjectProperty" && !property.computed &&
      !["__proto__", "toJSON"].includes(propertyName(property.key) ?? ""));
  }
  function stringProof(node: t.Node, scope: Scope, depth = 0): StringProof | undefined {
    if (unsafe || depth >= 16) return;
    node = unwrap(node);
    if (node.type === "Identifier") {
      if (guardedString(node, scope)) return { kind: "primitive" };
      const binding = lookup(scope, node.name);
      const parameter = binding?.runtimeParameter;
      if (binding && !binding.written && parameter && closedRuntimeFunctions.has(parameter.owner)) {
        stringInputOwners.add(parameter.owner);
        return { kind: "parameter", ...parameter };
      }
      if (binding?.alias && !binding.written && !modifiedReceivers.has(binding))
        return stringProof(binding.alias.node, binding.alias.scope, depth + 1);
      return;
    }
    if (node.type === "StringLiteral" || node.type === "TemplateLiteral") return { kind: "primitive" };
    if (node.type === "ConditionalExpression" || node.type === "LogicalExpression") {
      const leftNode = node.type === "ConditionalExpression" ? node.consequent : node.left;
      const left = stringProof(leftNode, scope, depth + 1);
      const right = stringProof(node.type === "ConditionalExpression" ? node.alternate : node.right, scope, depth + 1);
      if (node.type === "LogicalExpression" && (node.operator === "??" || node.operator === "||") && right) {
        // The fallback must also prove string before a nullable native accessor
        // can supply evidence for this expression.
        const value = runtimeProof(leftNode, scope, depth + 1);
        if (value && (!left || left.kind === "runtime")) return { kind: "both", left: { kind: "runtime", value, nullable: true }, right };
      }
      if (node.type === "LogicalExpression" && node.operator === "??" && left) return left;
      return left && right && { kind: "both", left, right };
    }
    if (memberNode(node)) {
      const value = runtimeProof(node, scope, depth + 1);
      if (value) return { kind: "runtime", value };
    }
    const awaited = node.type === "AwaitExpression";
    if (awaited && node.type === "AwaitExpression") {
      const origin = originOf(node.argument, scope);
      if (!origin) return;
      ({ node, scope } = origin);
    }
    if (node.type !== "CallExpression") return;
    const callee = unwrap(node.callee);
    const target = reference(callee, scope);
    if (target) return { kind: "call", target, awaited };
    if (awaited) {
      const value = runtimeProof(node, scope, depth + 1);
      return value && { kind: "runtime", value: { kind: "await", value } };
    }
    if (native(callee, scope, "String")) return { kind: "primitive", intrinsic: "String" };
    if (native(callee, scope, "atob")) return { kind: "primitive", intrinsic: "atob" };
    if (callee.type !== "MemberExpression") return;
    const method = propertyName(callee.property, callee.computed);
    const object = unwrap(callee.object);
    if (method === "stringify" && native(object, scope, "JSON") && node.arguments.length === 1 &&
      jsonStringArgument(node.arguments[0], scope)) return { kind: "primitive", intrinsic: "JSON" };
    if (method === "toString") {
      const buffer = originOf(object, scope);
      const builder = buffer?.node.type === "CallExpression" ? unwrap(buffer.node.callee) : undefined;
      if (buffer && builder?.type === "MemberExpression" && propertyName(builder.property, builder.computed) === "from" &&
        native(unwrap(builder.object), buffer.scope, "Buffer")) return { kind: "primitive", intrinsic: "Buffer" };
    }
    if (method === "getData" || method === "getAttribute" || method === "get") {
      const value = runtimeProof(node, scope, depth + 1);
      return value && { kind: "runtime", value };
    }
    if (!method || !isStringReturningMethod(method) || !intrinsicIntact("String")) return;
    const pattern = replacesString(method) ? knownStringPattern(node.arguments[0], scope) : "missing";
    if (!pattern) return;
    const receiver = stringProof(object, scope, depth + 1);
    return receiver && { kind: "method", receiver, ...(pattern === "regex" ? { regex: true } : {}) };
  }
  function isArrayValue(node: t.Node, scope: Scope, depth = 0, fresh = false, allowSplit = true, owner?: string, rejectEscapedArray = false): boolean {
    if (depth >= 16 || unsafe) return false;
    node = unwrap(node);
    if (fresh && owner && node.type === "Identifier") {
      const binding = lookup(scope, node.name);
      return !!binding && binding.arrayOwner === owner && !binding.written &&
        !modifiedReceivers.has(binding) && !escapingArrays.has(binding);
    }
    const origin = fresh ? { node: unwrap(node), scope } : originOf(node, scope, 0, rejectEscapedArray);
    if (!origin) return false;
    node = origin.node;
    scope = origin.scope;
    if (node.type === "ArrayExpression") return true;
    if (node.type === "ConditionalExpression")
      return isArrayValue(node.consequent, scope, depth + 1, fresh, allowSplit, owner, rejectEscapedArray) &&
        isArrayValue(node.alternate, scope, depth + 1, fresh, allowSplit, owner, rejectEscapedArray);
    if (!callNode(node) || (fresh && node.type === "OptionalCallExpression")) return false;
    const callee = unwrap(node.callee);
    if (isArrayFactory(callee, scope)) return true;
    if (!memberNode(callee)) return false;
    const method = propertyName(callee.property, callee.computed) ?? "";
    if (allowSplit && method === "split" && intrinsicIntact("String") && isStringValue(callee.object, scope)) {
      const separator = node.arguments[0];
      return !separator || separator.type === "StringLiteral" ||
        (separator.type === "RegExpLiteral" && intrinsicIntact("RegExp"));
    }
    // sort returns its receiver. Only propagate through a fresh chain;
    // a named alias of an existing array can still replace its methods.
    return method === "sort" ? isArrayValue(callee.object, scope, depth + 1, true, allowSplit, owner, rejectEscapedArray) :
      arrayReturningMethods.has(method) && isArrayValue(callee.object, scope, depth + 1, false, allowSplit, owner, rejectEscapedArray);
  }
  function hasNativePromise(node: t.Node, scope: Scope): boolean {
    if (!intrinsicIntact("Promise")) return false;
    if (nativeConstructor(node, scope, "Promise")) return true;
    const origin = originOf(node, scope);
    if (!origin) return false;
    ({ node, scope } = origin);
    if (node.type === "ImportExpression") return true;
    if (!callNode(node)) return false;
    const callee = unwrap(node.callee);
    if (native(callee, scope, "fetch")) return true;
    if (!memberNode(callee)) return false;
    const method = propertyName(callee.property, callee.computed) ?? "";
    if (!["json", "text", "blob", "arrayBuffer", "formData", "bytes"].includes(method) ||
      !intrinsicIntact("Response")) return false;
    if (nativeConstructor(callee.object, scope, "Response")) return true;
    const response = originOf(callee.object, scope);
    if (response?.node.type !== "AwaitExpression") return false;
    const awaited = unwrap(response.node.argument);
    return callNode(awaited) && native(unwrap(awaited.callee), response.scope, "fetch");
  }
  function observerCallback(node: t.Node, scope: Scope): Reference | undefined {
    const observer = nativeConstructor(node, scope, "IntersectionObserver");
    if (!observer) return;
    const callback = observer.node.arguments[0];
    return callback && reference(callback, observer.scope);
  }
  function callbackReference(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, direct?: Reference) {
    if (unsafe) return undefined;
    const event = domCallbacks.get(node);
    if (event && intrinsicIntact("EventTarget")) return event;
    const callee = unwrap(node.callee);
    let callback: t.Node | undefined;
    if (direct && "source" in direct && direct.source === "react" && reactCallbacks.has(direct.name)) {
      callback = node.arguments[0];
    } else if (callee.type === "Identifier" && runtimeCallbacks.has(callee.name) && global(callee.name, scope)) {
      callback = node.arguments[0];
    } else if (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") {
      const method = propertyName(callee.property, callee.computed) ?? "";
      const receiver = unwrap(callee.object);
      if (method === "from" && isArrayFactory(callee, scope)) callback = node.arguments[1];
      else if (runtimeCallbacks.has(method) && receiver.type === "Identifier" &&
        (receiver.name === "window" || receiver.name === "globalThis") && global(receiver.name, scope) &&
        !globalDomWrites.has(method) && intrinsicIntact(method)) callback = node.arguments[0];
      else if (promiseMethods.has(method) && hasNativePromise(receiver, scope))
        callback = node.arguments[0];
      else if (method === "observe") return observerCallback(receiver, scope);
    }
    return callback ? reference(callback, scope) : undefined;
  }
  function resultCallback(node: t.CallExpression | t.OptionalCallExpression, scope: Scope): ResultCallback | undefined {
    const callee = unwrap(node.callee);
    if (unsafe || !memberNode(callee)) return;
    const method = propertyName(callee.property, callee.computed) ?? "";
    const promise = promiseMethods.has(method) && intrinsicIntact("Promise");
    const array = arrayCallbackMethods.has(method) && intrinsicIntact("Array");
    if (!promise && !array) return;
    const argument = node.arguments[0];
    const target = argument && reference(argument, scope);
    const origin = originOf(callee.object, scope);
    if (!target || !origin) return;
    let receiver = origin.node;
    const awaited = array && receiver.type === "AwaitExpression";
    if (array && receiver.type === "AwaitExpression") receiver = unwrap(receiver.argument);
    if (!callNode(receiver)) return;
    const producer = unwrap(receiver.callee);
    const source = reference(producer, origin.scope);
    if (source) return { receiver: source, target, kind: promise ? "promise" : awaited ? "awaitedArray" : "array" };
    // MongoClient's instance connect/close methods return native promises.
    // Require the actual package constructor, never a matching method name alone.
    if (!promise || writtenIntrinsics.has("import:mongodb") || !memberNode(producer) || !["connect", "close"].includes(propertyName(producer.property, producer.computed) ?? "")) return;
    const instance = originOf(producer.object, origin.scope);
    if (instance?.node.type !== "NewExpression") return;
    const constructor = reference(instance.node.callee, instance.scope);
    if (constructor && "source" in constructor && constructor.source === "mongodb" && constructor.name === "MongoClient")
      return { source: constructor.source, target, kind: "package" };
  }
  const mongoDriverWritten = writtenIntrinsics.has("import:mongodb");
  function isMongoClient(node: t.NewExpression, scope: Scope) {
    const target = reference(node.callee, scope);
    return target && "source" in target && target.source === "mongodb" && target.name === "MongoClient";
  }
  function cacheSlot(node: t.Node, scope: Scope) {
    if (node.type !== "MemberExpression" || node.object.type !== "Identifier") return;
    const binding = lookup(scope, node.object.name);
    const name = propertyName(node.property, node.computed);
    if (binding?.alias && !binding.written && name) return { binding, name };
  }
  function sameSlot(a: ReturnType<typeof cacheSlot>, b: ReturnType<typeof cacheSlot>) {
    return a && b && a.binding === b.binding && a.name === b.name;
  }
  function cacheAssignments(slot: NonNullable<ReturnType<typeof cacheSlot>>) {
    const writes = receiverWrites.filter(({ node, scope, property }) =>
      (!property || property === slot.name) && node.type === "Identifier" && lookup(scope, node.name) === slot.binding);
    const assignments = memberAssignments.filter(({ node, scope }) => sameSlot(cacheSlot(node.left, scope), slot));
    if (writes.length !== assignments.length || assignments.some(entry => entry.node.operator !== "=")) return;
    return assignments.filter(({ node, scope }) =>
      node.right.type !== "Identifier" || node.right.name !== "undefined" || !global("undefined", scope));
  }
  function mongoConnection(node: t.Node, scope: Scope): boolean {
    node = unwrap(node);
    if (!callNode(node) || !memberNode(node.callee)) return false;
    const method = propertyName(node.callee.property, node.callee.computed);
    if (method === "catch" && intrinsicIntact("Promise")) {
      const handler = node.arguments[0];
      if (!handler || !isFunction(handler) || handler.body.type !== "BlockStatement") return false;
      const statements = handler.body.body;
      const id = ids.get(handler);
      return !!id && !returns.has(id) && statements[statements.length - 1]?.type === "ThrowStatement" &&
        mongoConnection(node.callee.object, scope);
    }
    if (method !== "connect") return false;
    const connection = originOf(node.callee.object, scope);
    return !!connection && connection.node.type === "NewExpression" && !!isMongoClient(connection.node, connection.scope);
  }
  function cacheInitializer(binding: Binding) {
    const init = binding.alias?.node;
    const empty = (node: t.Node | undefined) => node?.type === "ObjectExpression" && !node.properties.length;
    if (empty(init)) return true;
    if (init?.type !== "LogicalExpression" || init.operator !== "??" || !empty(init.right) ||
      init.left.type !== "MemberExpression") return false;
    const receiver = intrinsicWriteRoot(init.left.object, binding.alias!.scope);
    return receiver !== undefined && globalObjects.has(receiver);
  }
  function hasMongoClientCache(values: { node: t.Node | null | undefined; scope: Scope }[]) {
    if (mongoDriverWritten) return false;
    const first = values[0];
    const slot = first.node && cacheSlot(first.node, first.scope);
    if (!slot || !cacheInitializer(slot.binding) || relatedBindings.has(slot.binding) || !values.every(({ node, scope }) => node && sameSlot(slot, cacheSlot(node, scope))))
      return false;
    const writes = cacheAssignments(slot);
    return !!writes?.length && writes.every(({ node, scope }) => {
      if (node.right.type !== "AwaitExpression") return false;
      const promise = cacheSlot(node.right.argument, scope);
      if (!promise || promise.binding !== slot.binding || sameSlot(promise, slot)) return false;
      const sources = cacheAssignments(promise);
      return !!sources?.length && sources.every(source => mongoConnection(source.node.right, source.scope));
    });
  }
  function tupleItem({ init, index, scope }: NonNullable<Binding["tuple"]>, depth: number) {
    if (init.type !== "AwaitExpression" || !intrinsicIntact("Array")) return;
    const call = unwrap(init.argument);
    if (call.type !== "CallExpression" || call.callee.type !== "MemberExpression" ||
      !native(unwrap(call.callee.object), scope, "Promise") ||
      propertyName(call.callee.property, call.callee.computed) !== "all") return;
    const list = call.arguments[0];
    if (list?.type !== "ArrayExpression" || list.elements.some(node => node?.type === "SpreadElement")) return;
    const element = list.elements[index];
    return element ? mongoExpression(element, scope, depth + 1) : undefined;
  }
  function catchesWithArray(node: t.Node | undefined) {
    if (!node || (node.type !== "ArrowFunctionExpression" && node.type !== "FunctionExpression") || node.generator) return false;
    if (node.body.type !== "BlockStatement") return unwrap(node.body).type === "ArrayExpression";
    const first = node.body.body[0];
    return node.body.body.length === 1 && first.type === "ReturnStatement" && !!first.argument &&
      unwrap(first.argument).type === "ArrayExpression";
  }
  function mongoExpression(node: t.Node, scope: Scope, depth = 0): MongoExpression | undefined {
    if (unsafe || depth >= 16) return;
    const origin = originOf(node, scope, 0, true);
    if (!origin) return;
    ({ node, scope } = origin);
    if (node.type === "ArrayExpression") return { kind: "array" };
    if (node.type === "ConditionalExpression") {
      const left = mongoExpression(node.consequent, scope, depth + 1);
      const right = mongoExpression(node.alternate, scope, depth + 1);
      return left && right && { kind: "both", left, right };
    }
    if (node.type === "Identifier") {
      const binding = lookup(scope, node.name);
      const parameter = binding?.runtimeParameter;
      if (binding && parameter && closedRuntimeFunctions.has(parameter.owner) && safeArrayUse(binding)) {
        arrayInputOwners.add(parameter.owner);
        return { kind: "arrayParameter", ...parameter };
      }
      const tuple = binding?.tuple;
      const value = tuple && tupleItem(tuple, depth);
      return value && { kind: "tupleItem", value };
    }
    if (node.type === "NewExpression" && isMongoClient(node, scope) && !mongoDriverWritten) return { kind: "client" };
    if (node.type === "AwaitExpression") {
      const value = mongoExpression(node.argument, scope, depth + 1);
      return value && { kind: "await", value };
    }
    if (!callNode(node)) return;
    const callee = unwrap(node.callee);
    const target = reference(callee, scope);
    if (target) return { kind: "call", target };
    if (!memberNode(callee)) return;
    const name = propertyName(callee.property, callee.computed);
    if (!name) return;
    if (name === "catch" && node.type === "CallExpression" && callee.type === "MemberExpression" &&
      intrinsicIntact("Promise") && catchesWithArray(node.arguments[0])) {
      const value = mongoExpression(callee.object, scope, depth + 1);
      return value && { kind: "arrayCatch", value };
    }
    if (!mongoChainMethods.has(name)) return;
    const value = mongoExpression(callee.object, scope, depth + 1);
    return value && { kind: "method", name, value };
  }
  function mongoCall(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, caller: string) {
    const callee = unwrap(node.callee);
    if (!memberNode(callee)) return;
    const method = propertyName(callee.property, callee.computed);
    if (!method || (!mongoChainMethods.has(method) && !arrayMethods.has(method))) return;
    const receiver = mongoExpression(callee.object, scope);
    if (!receiver) return;
    const argument = node.arguments[0];
    const callback = intrinsicIntact("Array") && arrayCallbackMethods.has(method) && argument
      ? reference(argument, scope) : undefined;
    // Reuse the typed Db boundary only at the exact call supplying that return.
    const declared = method === "db" && returnsDeclaredDb(caller, asyncIds.has(caller)) &&
      returns.get(caller)?.some(returned => returned.node === node);
    return { receiver: declared ? { kind: "declaredClient" as const, client: receiver } : receiver,
      method, ...(callback ? { callback } : {}) };
  }
  function returnsDeclaredDb(owner: string, async: boolean) {
    const annotation = returnTypes.get(owner);
    if (!annotation) return false;
    let { type } = annotation;
    if (async && type.type === "TSTypeReference" && type.typeName.type === "Identifier" && type.typeName.name === "Promise")
      type = type.typeArguments?.params[0] ?? type;
    else if (async) return false;
    return type.type === "TSTypeReference" && type.typeName.type === "Identifier" &&
      mongoDbType(annotation.scope, type.typeName.name);
  }
  function splitSource(node: t.Node, scope: Scope, depth = 0): SplitProof | undefined {
    if (depth >= 16) return;
    const origin = originOf(node, scope);
    if (!origin || origin.node.type !== "CallExpression" || origin.node.callee.type !== "MemberExpression") return;
    const member = origin.node.callee;
    const method = propertyName(member.property, member.computed);
    if (method === "split") {
      const pattern = knownStringPattern(origin.node.arguments[0], origin.scope);
      const receiver = pattern && stringProof(member.object, origin.scope);
      return receiver ? { receiver, ...(pattern === "regex" ? { regex: true } : {}) } : undefined;
    }
    if (method && arrayReturningMethods.has(method)) return splitSource(member.object, origin.scope, depth + 1);
  }
  function isDocumentWrite(node: t.Node, scope: Scope, depth = 0): boolean {
    if (depth >= 16) return false;
    node = unwrap(node);
    if (node.type === "Identifier") {
      if (node.name === "document" && global("document", scope)) return true;
      const alias = lookup(scope, node.name)?.alias;
      return !!alias && isDocumentWrite(alias.node, alias.scope, depth + 1);
    }
    if (!memberNode(node)) return false;
    const property = propertyName(node.property, node.computed);
    if (property === "__proto__") return isDocumentWrite(node.object, scope, depth + 1);
    if (property !== "document") return false;
    const object = originOf(node.object, scope)?.node;
    return object?.type === "Identifier" && globalObjects.has(object.name);
  }
  function guardedElement(node: t.Identifier, scope: Scope): boolean {
    const binding = lookup(scope, node.name);
    return !!binding && !binding.written && earlyElementGuards.some(guard =>
      guard.identifier === node.name && lookup(guard.scope, guard.identifier) === binding &&
      node.start != null && node.end != null && guard.after <= node.start && node.end <= guard.end &&
      native(guard.constructor, guard.scope, guard.constructor.name));
  }
  function nativeInstanceTest(test: t.Node, branch: t.Node, scope: Scope, depth: number): RuntimeProof | undefined {
    test = unwrap(test);
    if (test.type !== "BinaryExpression") return;
    const left = unwrap(test.left), right = unwrap(test.right);
    const receiverBinding = identifierBinding(left, scope);
    if (test.operator === "instanceof" && right.type === "Identifier" &&
      native(right, scope, right.name) && isNodesEquivalent(left, unwrap(branch)) &&
      (!receiverBinding || !modifiedRuntimeReceivers.has(receiverBinding))) {
      const value = right.name === "Date" ? "Date" : elementClasses.has(right.name) ? "Element" : undefined;
      if (value) return { kind: "known", value };
    }
    if (test.operator !== "===" || !memberNode(left) || !memberNode(right) ||
      propertyName(left.property, left.computed) !== "nodeType" ||
      propertyName(right.property, right.computed) !== "ELEMENT_NODE" ||
      !native(unwrap(right.object), scope, "Node") || !isNodesEquivalent(unwrap(left.object), unwrap(branch))) return;
    const receiver = runtimeProof(left.object, scope, depth + 1);
    return receiver && { kind: "element", receiver };
  }
  const attachedMediaRefs = new Set<Binding>();
  const escapedMediaRefs = new Set<Binding>();
  function refCurrent(node: t.Node, scope: Scope) {
    if (!memberNode(node) || propertyName(node.property, node.computed) !== "current") return;
    const receiver = unwrap(node.object);
    return receiver.type === "Identifier" ? lookup(scope, receiver.name) : undefined;
  }
  if (mediaRefAttachments.size) {
    for (const read of reads) {
      if (read.refUse !== "attach") continue;
      const binding = lookup(read.scope, read.name);
      if (binding?.alias) attachedMediaRefs.add(binding);
    }
    for (const read of reads) {
      if (read.refUse) continue;
      const binding = lookup(read.scope, read.name);
      if (binding && attachedMediaRefs.has(binding)) escapedMediaRefs.add(binding);
    }
    const ignoreReceiverWrites = new Set<Binding>();
    for (const { node, scope } of receiverWrites) {
      const receiver = originOf(node, scope, 0, false, ignoreReceiverWrites);
      const binding = receiver && refCurrent(receiver.node, receiver.scope);
      if (binding && attachedMediaRefs.has(binding)) escapedMediaRefs.add(binding);
    }
  }
  function provenMediaRef(node: t.Node, scope: Scope): boolean {
    const binding = refCurrent(node, scope);
    if (!binding?.alias || binding.written || modifiedReceivers.has(binding) ||
      !attachedMediaRefs.has(binding) || escapedMediaRefs.has(binding)) return false;
    const { node: init, scope: aliasScope } = binding.alias;
    if (init.type !== "CallExpression" || init.arguments.length !== 1 || init.arguments[0].type !== "NullLiteral") return false;
    const hook = reference(init.callee, aliasScope);
    return !!hook && "source" in hook && hook.source === "react" && hook.name === "useRef";
  }
  // Only named declarations whose value never escapes and whose binding is
  // stable can be specialized from the complete set of direct local calls.
  const closedRuntimeFunctions = new Set(unsafe || sloppyScript ? [] : candidates.flatMap(c => {
    const binding = c.binding;
    return c.node.type === "FunctionDeclaration" && c.scope.bindings.get(c.name) === binding &&
      !binding.written && binding.value && "id" in binding.value &&
      !exportedIds.has(binding.value.id) && !escapedFunctions.has(binding.value.id)
      ? [binding.value.id] : [];
  }));
  const stateFieldProofs = new Map<Binding, Map<string, RuntimeProof | undefined>>();
  let bindingReads: Map<Binding, typeof reads> | undefined;
  function usesOf(binding: Binding) {
    if (!bindingReads) {
      bindingReads = new Map();
      for (const read of reads) {
        const owner = lookup(read.scope, read.name);
        if (!owner) continue;
        const uses = bindingReads.get(owner) ?? [];
        uses.push(read);
        bindingReads.set(owner, uses);
      }
    }
    return bindingReads.get(binding) ?? [];
  }
  function identifierBinding(node: t.Node | null | undefined, scope: Scope) {
    return node?.type === "Identifier" ? lookup(scope, node.name) : undefined;
  }
  function reactHook(node: t.Node, scope: Scope, name: string) {
    const hook = reference(node, scope);
    return !!hook && "source" in hook && hook.source === "react" && hook.name === name;
  }
  function recordKey(node: t.ObjectMember) {
    if (node.type !== "ObjectProperty" || node.computed) return;
    const key = propertyName(node.key, false);
    if (key !== "__proto__") return key;
  }
  function inertPatch(node: t.Node, scope: Scope, field: string) {
    const parameter = identifierBinding(node, scope);
    const slot = parameter?.runtimeParameter;
    if (!parameter || !slot || parameter.written || modifiedReceivers.has(parameter) ||
      !closedRuntimeFunctions.has(slot.owner) || !usesOf(parameter).every(read =>
        read.parent?.type === "SpreadElement" && read.grandparent?.type === "ObjectExpression")) return false;
    const invocations = directRuntimeCalls.get(slot.owner);
    return !!invocations?.length && invocations.every(({ node: call }) => {
      const argument = call.arguments[slot.slot];
      if (call.arguments.slice(0, slot.slot).some(arg => arg.type === "SpreadElement" || arg.type === "ArgumentPlaceholder")) return false;
      if (!argument || argument.type === "SpreadElement" || argument.type === "ArgumentPlaceholder") return false;
      const patch = unwrap(argument);
      return patch.type === "ObjectExpression" && patch.properties.every(property => {
        if (property.type === "SpreadElement") return false;
        const name = recordKey(property);
        return name !== undefined && name !== field;
      });
    });
  }
  function safeRecordUse(read: typeof reads[number]) {
    const { node, parent, grandparent, scope } = read;
    if (!parent || !node) return false;
    if (memberNode(parent) && parent.object === node)
      return propertyName(parent.property, parent.computed) !== undefined &&
        (!grandparent || !callNode(grandparent) || grandparent.callee !== parent) &&
        !(grandparent?.type === "TaggedTemplateExpression" && grandparent.tag === parent);
    if (parent.type === "VariableDeclarator" && parent.init === node && parent.id.type === "ObjectPattern" &&
      grandparent?.type === "VariableDeclaration" && grandparent.kind === "const")
      return parent.id.properties.every(property =>
        property.type === "ObjectProperty" && !property.computed && property.value.type === "Identifier");
    if (parent.type === "UnaryExpression" && parent.operator === "!") return true;
    if (parent.type === "LogicalExpression" && parent.operator === "&&" && parent.left === node ||
      (parent.type === "IfStatement" || parent.type === "ConditionalExpression") && parent.test === node) return true;
    return parent.type === "ArrayExpression" && !!grandparent && callNode(grandparent) &&
      grandparent.arguments[1] === parent && reactHook(grandparent.callee, scope, "useEffect");
  }
  // Follow a field only when every state write seeds a provable value or
  // copies the field from the previous snapshot. Check spread precedence
  // against the actual patch arguments, since a TS type cannot exclude keys.
  function stateField(state: Binding, field: string, depth: number): RuntimeProof | undefined {
    const hook = state.reactState;
    if (!hook || state.written || modifiedReceivers.has(state) || !reactHook(hook.call.callee, hook.scope, "useState")) return;
    const setter = lookup(hook.scope, hook.setter);
    if (!setter || setter === state || setter.written || modifiedReceivers.has(setter)) return;
    const fields = stateFieldProofs.get(state) ?? new Map<string, RuntimeProof | undefined>();
    stateFieldProofs.set(state, fields);
    if (fields.has(field)) return fields.get(field);
    fields.set(field, undefined);
    const preserved = new Set<t.SpreadElement>();
    const copies = new Set<Binding>();
    const roots: RuntimeProof[] = [];
    const writes = usesOf(setter);
    for (const { directCall, scope } of writes) {
      if (!directCall || directCall.arguments.length !== 1) return;
      const argument = unwrap(directCall.arguments[0]);
      if (argument.type === "NullLiteral") continue;
      const copy = identifierBinding(argument, scope);
      const alias = copy?.alias;
      if (copy && (!alias || copy.written || modifiedReceivers.has(copy) ||
        !usesOf(copy).every(read => read.parent === directCall || safeRecordUse(read)))) return;
      const record = alias?.node ?? argument;
      const recordScope = alias?.scope ?? scope;
      if (record.type !== "ObjectExpression") return;
      if (copy) copies.add(copy);
      let seeded = false;
      for (const property of record.properties) {
        if (property.type === "SpreadElement") {
          const from = unwrap(property.argument);
          if (identifierBinding(from, recordScope) === state) {
            preserved.add(property);
            seeded = true;
          } else if (!inertPatch(from, recordScope, field)) return;
        } else {
          const key = recordKey(property);
          if (key === undefined || property.type !== "ObjectProperty") return;
          if (key !== field) continue;
          const receiver = unwrap(property.value);
          const binding = identifierBinding(receiver, recordScope);
          if (binding && modifiedRuntimeReceivers.has(binding)) return;
          const proof = runtimeProof(receiver, recordScope, depth + 1);
          if (!proof) return;
          roots.push(proof);
          seeded = true;
        }
      }
      if (!seeded) return;
    }
    if (!roots.length || !usesOf(state).every(read =>
      read.parent?.type === "SpreadElement" && preserved.has(read.parent) || safeRecordUse(read))) return;

    const isField = (node: t.Node, scope: Scope) => {
      let record: t.Node;
      let key: string | undefined;
      if (memberNode(node)) {
        record = unwrap(node.object);
        key = propertyName(node.property, node.computed);
      } else {
        const alias = identifierBinding(node, scope)?.fieldAlias;
        if (!alias) return false;
        record = unwrap(alias.node);
        key = alias.name;
        scope = alias.scope;
      }
      const binding = identifierBinding(record, scope);
      return !!binding && (binding === state || copies.has(binding)) && (key === undefined || key === field);
    };
    // Member and destructuring aliases refer to the same element. A method
    // write through any of them invalidates the native receiver evidence.
    if (receiverWrites.some(({ node, scope, contentAssignment }) => {
      if (contentAssignment) return false;
      const origin = originOf(node, scope, 0, false, new Set<Binding>());
      return !!origin && isField(origin.node, origin.scope);
    })) return;

    const proof: RuntimeProof = { kind: "reactState", values: roots };
    fields.set(field, proof);
    return proof;
  }
  function runtimeStateField(node: t.Node, scope: Scope, field: string, depth: number): RuntimeProof | undefined {
    if (sloppyScript || depth >= 16) return;
    const binding = identifierBinding(unwrap(node), scope);
    if (!binding || binding.written || modifiedReceivers.has(binding)) return;
    if (binding.reactState) return stateField(binding, field, depth);
    const alias = binding.alias;
    if (alias?.node.type !== "ObjectExpression") return;
    const [first, ...patches] = alias.node.properties;
    if (first?.type !== "SpreadElement" || !patches.every(patch =>
      patch.type === "SpreadElement" && inertPatch(unwrap(patch.argument), alias.scope, field))) return;
    const state = identifierBinding(unwrap(first.argument), alias.scope);
    return state?.reactState ? stateField(state, field, depth) : undefined;
  }
  const runtimeInputOwners = new Set<string>();
  const stringInputOwners = new Set<string>();
  const arrayInputOwners = new Set<string>();
  function runtimeProof(node: t.Node, scope: Scope, depth = 0): RuntimeProof | undefined {
    if (unsafe || depth >= 16) return;
    node = unwrap(node);
    const guarded = identifierBinding(node, scope);
    if (node.type === "Identifier" && guarded && guardedElement(node, scope) &&
      !modifiedRuntimeReceivers.has(guarded)) return { kind: "known", value: "Element" };
    const origin = originOf(node, scope, 0, false, modifiedRuntimeReceivers);
    if (!origin) return;
    ({ node, scope } = origin);
    if (node.type === "Identifier") {
      const binding = lookup(scope, node.name);
      if (binding?.reactEvent) return { kind: "known", value: binding.reactEvent, source: "react" };
      if (binding?.collectionItem) {
        const { node: collection, scope: collectionScope, method, entry } = binding.collectionItem;
        const producer = collectionProof(collection, collectionScope, depth + 1);
        if (producer) return { kind: "collectionItem", receiver: producer, method, entry };
      }
      const field = binding?.fieldAlias;
      const state = field && runtimeStateField(field.node, field.scope, field.name, depth + 1);
      if (state) return state;
      const parameter = binding?.runtimeParameter;
      if (parameter) {
        runtimeInputOwners.add(parameter.owner);
        return { kind: "parameter", ...parameter };
      }
    }
    if (node.type === "Identifier" && node.name === "document" && global("document", scope)) return { kind: "known", value: "Document" };
    if (native(node, scope, "window")) return { kind: "known", value: "Window" };
    if (native(node, scope, "navigator")) return { kind: "known", value: "Navigator" };
    if (native(node, scope, "location")) return { kind: "known", value: "Location" };
    if (native(node, scope, "history")) return { kind: "known", value: "History" };
    if (native(node, scope, "process")) return { kind: "known", value: "Process" };
    if (node.type === "NullLiteral") return { kind: "known", value: "null" };
    if (node.type === "RegExpLiteral") return { kind: "known", value: "RegExp" };
    if (node.type === "AwaitExpression") {
      const value = runtimeProof(node.argument, scope, depth + 1);
      return value && { kind: "await", value };
    }
    if (node.type === "NewExpression") {
      const callee = unwrap(node.callee);
      if (callee.type === "Identifier" && native(callee, scope, callee.name)) {
        const value = nativeConstructors.find(name => name === callee.name);
        if (value) return { kind: "known", value };
      }
      if (memberNode(callee) && propertyName(callee.property, callee.computed) === "DateTimeFormat" &&
        native(unwrap(callee.object), scope, "Intl")) return { kind: "known", value: "DateTimeFormat" };
    }
    if (node.type === "ConditionalExpression" || node.type === "LogicalExpression" && node.operator === "??") {
      const left = node.type === "ConditionalExpression"
        ? nativeInstanceTest(node.test, node.consequent, scope, depth) ?? runtimeProof(node.consequent, scope, depth + 1)
        : runtimeProof(node.left, scope, depth + 1);
      const right = runtimeProof(node.type === "ConditionalExpression" ? node.alternate : node.right, scope, depth + 1);
      return left && right && { kind: "merge", left, right };
    }
    if (memberNode(node)) {
      if (provenMediaRef(node, scope)) return { kind: "known", value: "MediaElement", source: "react" };
      const name = propertyName(node.property, node.computed);
      if (!name) return;
      const state = runtimeStateField(node.object, scope, name, depth + 1);
      if (state) return state;
      if (!runtimePropertyNames.has(name)) {
        const object = unwrap(node.object);
        // A computed environment key still needs a statically known name.
        if (!memberNode(object) || propertyName(object.property, object.computed) !== "env" ||
          !native(unwrap(object.object), scope, "process")) return;
      }
      const receiver = runtimeProof(node.object, scope, depth + 1);
      return receiver && { kind: "property", name, receiver };
    }
    if (!callNode(node)) return;
    const callee = unwrap(node.callee);
    if (native(callee, scope, "fetch")) return { kind: "known", value: "FetchPromise" };
    const target = reference(callee, scope);
    if (target) {
      if ("source" in target && target.source === "next/headers") {
        const value = target.name === "headers" ? "NextHeadersPromise" : target.name === "cookies" ? "NextCookiesPromise" : undefined;
        if (value) return { kind: "known", value, source: target.source };
      }
      if ("source" in target && (target.source === "crypto" || target.source === "node:crypto")) {
        const result = target.name === "createHash" ? "Hash" : target.name === "createHmac" ? "Hmac" :
          target.name === "pbkdf2Sync" ? "Buffer" : undefined;
        if (result) return { kind: "known", value: result, source: target.source, guard: "import:crypto" };
      }
      const argument = node.arguments[0];
      if ("id" in target && closedRuntimeFunctions.has(target.id) && node.arguments.length === 1 &&
        argument.type !== "SpreadElement" && argument.type !== "ArgumentPlaceholder") {
        const proof = runtimeProof(argument, scope, depth + 1);
        if (proof?.kind === "reactState") return { kind: "stateCall", target, argument: proof };
      }
      return { kind: "call", target };
    }
    if (!memberNode(callee)) return;
    const name = propertyName(callee.property, callee.computed);
    const object = unwrap(callee.object);
    if (name === "from" && native(object, scope, "Array") && node.arguments.length === 1) {
      const argument = collectionProof(node.arguments[0], scope, depth + 1);
      if (argument) return { kind: "arrayFrom", value: argument };
    }
    if (name === "floor" && native(object, scope, "Math"))
      return { kind: "known", value: "Number", guard: "Math" };
    if (name === "from") {
      if (native(object, scope, "Buffer")) return { kind: "known", value: "Buffer" };
      const owner = reference(object, scope);
      if (owner && "source" in owner && (owner.source === "buffer" || owner.source === "node:buffer") && owner.name === "Buffer")
        return { kind: "known", value: "Buffer", source: owner.source };
    }
    if (!name || !runtimeMethodNames.has(name)) return;
    const receiver = name === "filter" || name === "entries" ? collectionProof(object, scope, depth + 1) :
      runtimeProof(object, scope, depth + 1);
    return receiver && { kind: "method", name, receiver };
  }
  function stringUse(node: t.CallExpression | t.OptionalCallExpression, scope: Scope): StringUse | undefined {
    if (unsafe || !intrinsicIntact("String")) return;
    const callee = unwrap(node.callee);
    if (!memberNode(callee)) return;
    const method = propertyName(callee.property, callee.computed);
    if (!method) return;
    if (stringLikeMethods.has(method) || isStringReturningMethod(method)) {
      const receiver = stringProof(callee.object, scope);
      if (callee.type === "OptionalMemberExpression" && callee.optional && receiver?.kind === "runtime")
        return { method, receiver: { ...receiver, nullable: true } };
      if (receiver) return { method, receiver };
    }
  }
  // A directly exported literal keeps its Array methods while all visible
  // consumers use read-only operations without handing the array to a callback.
  function safeArrayUse(binding: Binding, collection = false) {
    return !unsafe && !binding.written && !modifiedReceivers.has(binding) && usesOf(binding).every(read => {
      const { parent, grandparent, node } = read;
      if (parent?.type === "TSTypeQuery" && parent.exprName === node) return true;
      if (collection && parent?.type === "ForOfStatement" && parent.right === node) return true;
      if (!parent || !memberNode(parent) || parent.object !== node) return false;
      const method = propertyName(parent.property, parent.computed);
      if (method === "length") return true;
      if (collection && method === "entries" && grandparent && callNode(grandparent) &&
        grandparent.callee === parent && !grandparent.arguments.length) return true;
      if (!grandparent || !callNode(grandparent) || grandparent.callee !== parent || !method ||
        !["map", "flatMap", "filter", "find", "findIndex", "forEach", "every", "some"].includes(method)) return false;
      const callback = grandparent.arguments[0];
      return callback?.type === "ArrowFunctionExpression" && callback.params.length < 3 &&
        callback.params.every(param => param.type !== "RestElement");
    });
  }
  function collectionProof(node: t.Node, scope: Scope, depth: number): RuntimeProof | undefined {
    const binding = identifierBinding(unwrap(node), scope);
    return !binding || safeArrayUse(binding, true) ? runtimeProof(node, scope, depth) : undefined;
  }
  const literalArrayExports: string[] = [];
  const arrayImportEscapes: NonNullable<CallFacts["arrayImportEscapes"]> = [];
  for (const statement of program.body) {
    if (statement.type === "ExportNamedDeclaration" && !statement.source &&
      statement.declaration?.type === "VariableDeclaration" && statement.declaration.kind === "const") {
      for (const decl of statement.declaration.declarations) {
        if (decl.id.type !== "Identifier") continue;
        const binding = lookup(root, decl.id.name);
        if (binding?.alias?.node.type === "ArrayExpression" && safeArrayUse(binding))
          literalArrayExports.push(decl.id.name);
      }
    }
    if (statement.type === "ImportDeclaration" && statement.importKind !== "type" && statement.importKind !== "typeof") {
      for (const spec of statement.specifiers) {
        if (spec.type === "ImportNamespaceSpecifier") {
          arrayImportEscapes.push({ source: statement.source.value });
        } else if (spec.type === "ImportSpecifier" && spec.importKind !== "type" && spec.importKind !== "typeof") {
          const binding = lookup(root, spec.local.name);
          if (!binding || !safeArrayUse(binding))
            arrayImportEscapes.push({ source: statement.source.value, name: nameOf(spec.imported) });
        }
      }
    }
    if ((statement.type === "ExportNamedDeclaration" || statement.type === "ExportAllDeclaration") &&
      statement.source && statement.exportKind !== "type")
      arrayImportEscapes.push({ source: statement.source.value });
  }
  function arrayUse(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, method: string): ArrayUse | undefined {
    if (unsafe || !intrinsicIntact("Array") || !arrayMethods.has(method)) return;
    const callee = unwrap(node.callee);
    if (!memberNode(callee)) return;
    const argument = node.arguments[0];
    const callback = argument && arrayCallbackMethods.has(method) ? reference(argument, scope) : undefined;
    if (isArrayValue(callee.object, scope, 0, false, false, undefined, true)) return { kind: "local", method, callback };
    const object = unwrap(callee.object);
    const binding = identifierBinding(object, scope);
    const imported = binding?.value;
    if (imported && "source" in imported && imported.name !== "default" && !("namespace" in imported))
      return { kind: "import", source: imported.source, name: imported.name, method, callback };
    const proof = splitSource(callee.object, scope);
    if (proof) return { kind: "split", method, callback, proof };
    if (callback && isArrayValue(callee.object, scope)) return { kind: "callback", method, callback };
  }
  const otherMethodNames = new Set([...runtimeMethodNames, "entries", "catch"]);
  const cursorNames = new Set(["toArray", "limit", "skip", "project"]);
  function callResultKind(method: string): CallResultKind {
    if (cursorNames.has(method)) return "cursorNamed";
    if (stringLikeMethods.has(method)) return "stringNamed";
    return arrayNames.has(method) ? "arrayNamed" : "other";
  }
  function runtimeInvocation(callee: t.Node, scope: Scope): RuntimeInvocation | undefined {
    if (unsafe) return;
    const origin = originOf(callee, scope, 0, false, modifiedRuntimeReceivers);
    if (!origin) return;
    ({ node: callee, scope } = origin);
    if (callee.type === "Identifier") {
      const name = callee.name;
      if (nativeGlobalCalls.has(name) && native(callee, scope, name)) return { target: name, guards: [name] };
      const dispatch = lookup(scope, name)?.reactDispatch;
      if (!dispatch) return;
      const hook = reference(dispatch.call.callee, dispatch.scope);
      if (!hook || !("source" in hook) || hook.source !== "react") return;
      const action = hook.name === "useState" ? "setState" :
        hook.name === "useReducer" ? "dispatch" : hook.name === "useTransition" ? "startTransition" : undefined;
      return action ? { target: "React." + hook.name + " " + action, guards: ["import:react"], source: "react" } : undefined;
    }
    if (!memberNode(callee)) return;
    const name = propertyName(callee.property, callee.computed);
    const receiver = originOf(callee.object, scope, 0, false, modifiedRuntimeReceivers);
    if (!name || !receiver) return;
    const object = receiver.node;
    if (object.type === "Identifier" && native(object, receiver.scope, object.name) &&
      nativeStaticCalls.get(object.name)?.has(name)) {
      const root = object.name;
      const guards = root === "window" || root === "globalThis" ? [root, name] : [root];
      if (root === "window") guards.push("Window");
      if (root === "Buffer") guards.push("import:buffer");
      if (name === "addEventListener" || name === "removeEventListener") guards.push("EventTarget");
      return { target: root + "." + name, guards };
    }
    const imported = reference(object, receiver.scope);
    if (!imported || !("source" in imported)) return;
    if (imported.source === "mongodb" && imported.name === "ObjectId" && name === "isValid")
      return { target: "mongodb.ObjectId.isValid", guards: ["import:mongodb"], source: "mongodb" };
    if (imported.source === "next/server" && imported.name === "NextResponse" && name === "json")
      return { target: "NextResponse.json", guards: ["import:next/server"], source: "next/server" };
    if ((imported.source === "buffer" || imported.source === "node:buffer") &&
      imported.name === "Buffer" && nativeStaticCalls.get("Buffer")?.has(name))
      return { target: "Buffer." + name, guards: ["Buffer", "import:buffer"], source: imported.source };
  }
  function cachedReactCallback(callee: t.Node, scope: Scope) {
    const origin = originOf(callee, scope);
    if (origin?.node.type !== "CallExpression" || origin.node.arguments.length !== 1 ||
      !reactHook(origin.node.callee, origin.scope, "cache")) return;
    return reference(origin.node.arguments[0], origin.scope);
  }
  const calls: CallFacts["calls"] = pending.map(({ caller, node, scope }) => {
    const direct = reference(node.callee, scope);
    const dispatch = direct ? undefined : actionStateReference(node.callee, scope);
    const scheduled = callbackReference(node, scope, direct);
    const target = scheduled ?? dispatch ?? direct;
    const callee = unwrap(node.callee);
    const invocation = target ? undefined : runtimeInvocation(callee, scope);
    const reactCache = target ? undefined : cachedReactCallback(callee, scope);
    const calleeOrigin = target ? undefined : originOf(callee, scope);
    const returnedCallable = calleeOrigin && callNode(calleeOrigin.node) ?
      reference(calleeOrigin.node.callee, calleeOrigin.scope) : undefined;
    const callback = target ? undefined : resultCallback(node, scope);
    const mongo = target ? undefined : mongoCall(node, scope, caller);
    const origin = !target && memberNode(callee) ? receiverKind(callee.object, scope) : undefined;
    const method = memberNode(callee) ? propertyName(callee.property, callee.computed) : undefined;
    const category = origin === "call" ? callResultKind(method ?? "") : undefined;
    const text = target ? undefined : stringUse(node, scope);
    const array = !target && method ? arrayUse(node, scope, method) : undefined;
    const receiver = !target && method && runtimeMethodNames.has(method) && memberNode(callee)
      ? runtimeProof(callee.object, scope) : undefined;
    const runtimeCallback = receiver && (method === "catch" || method === "forEach") && node.arguments[0]
      ? reference(node.arguments[0], scope) : undefined;
    return { caller, target, ...(returnedCallable ? { returnedCallable } : {}), ...(invocation ? { invocation } : {}), ...(reactCache ? { reactCache } : {}),
      ...(receiver && method ? { runtime: { receiver, method, callback: runtimeCallback } } : {}),
      ...(category === "other" ? { otherMethod: method && otherMethodNames.has(method) ? method : "Other methods" } : {}), ...(text ? { stringUse: text } : {}), ...(array ? { arrayUse: array } : {}),
      ...(category === "arrayNamed" && method ? { arrayMethod: method } : {}),
      ...(category === "stringNamed" && method ? { stringMethod: method } : {}), ...(mongo ? { mongo } : {}), ...(callback ? { resultCallback: callback } : {}),
      ...(origin ? { dynamicReceiver: true, receiverKind: origin } : {}),
      ...(category ? { callResultKind: category } : {}), line: lineOf(node),
      column: (node.loc?.start.column ?? 0) + 1, range: callRange(node), ...(dispatch ? { dispatch: true } : {}),
      ...(scheduled ? { scheduled: true } : {}) };
  });
  const promiseIntact = !unsafe && intrinsicIntact("Promise");
  const arrayIntact = !unsafe && intrinsicIntact("Array");
  for (const fn of functions) {
    const async = !!fn.asyncResult;
    if (!promiseIntact) delete fn.asyncResult;
    if ((async && !promiseIntact) || !explicitReturns.has(fn.id)) continue;
    const values = returns.get(fn.id);
    if (!values?.length) continue;
    if (!async) {
      const callables = values.map(({ node, scope }) => node ? reference(node, scope) : undefined);
      if (callables.every(value => value !== undefined)) fn.callableResult = callables;
      const runtimeReturns = values.map(({ node, scope }) => node ? runtimeProof(node, scope) : undefined);
      if (runtimeReturns.every(value => value !== undefined)) fn.runtimeResult = runtimeReturns;
    }
    const stringReturns = values.map(({ node, scope }) => node ? stringProof(node, scope) : undefined);
    if (stringReturns.every(value => value !== undefined)) fn.stringResult = { async, returns: stringReturns };
    if (async && hasMongoClientCache(values)) fn.cachedMongoClient = true;
    if (arrayIntact && values.every(({ node, scope }) => node && isArrayValue(node, scope, 0, true, true, fn.id))) {
      fn.arrayResult = async ? "async" : "sync";
      if (!values.every(({ node, scope }) => node && isArrayValue(node, scope, 0, true, false, fn.id))) fn.arrayResultUsesSplit = true;
      continue;
    }
    const declaredDb = returnsDeclaredDb(fn.id, async);
    const proofs = values.map(({ node, scope }) => {
      const value = node && mongoExpression(node, scope);
      if (declaredDb && node?.type === "CallExpression" && value?.kind === "method" && value.name === "db")
        return { ...value, value: { kind: "declaredClient", client: value.value } } as const;
      return value ?? undefined;
    });
    if (proofs.every(proof => proof !== undefined) && arrayIntact) fn.mongoResult = { async, returns: proofs };
  }
  const closedFunctions = new Map(functions.filter(fn => closedRuntimeFunctions.has(fn.id)).map(fn => [fn.id, fn]));
  // Argument proofs may discover a parameter from another enclosing helper.
  function parameterInputs<T>(owner: string, proof: (node: t.Node, scope: Scope) => T | undefined) {
    return directRuntimeCalls.get(owner)?.map(({ node, scope }) => {
      const args: (T | null)[] = [];
      for (const argument of node.arguments) {
        if (argument.type === "SpreadElement" || argument.type === "ArgumentPlaceholder") break;
        args.push(proof(argument, scope) ?? null);
      }
      return args;
    });
  }
  for (const owner of stringInputOwners) {
    const fn = closedFunctions.get(owner);
    if (fn) fn.stringInputs = parameterInputs(owner, stringProof);
  }
  for (const owner of arrayInputOwners) {
    const fn = closedFunctions.get(owner);
    if (fn) fn.arrayInputs = parameterInputs(owner, mongoExpression);
  }
  for (const owner of runtimeInputOwners) {
    const fn = closedFunctions.get(owner);
    if (fn) fn.runtimeInputs = parameterInputs(owner, runtimeProof);
  }
  const changedStringIntrinsics = stringIntrinsics.filter(name => !intrinsicIntact(name) || globalDomWrites.has(name));
  const documentWritten = receiverWrites.some(({ node, scope, property }) =>
    isDocumentWrite(node, scope) ||
    property === "document" && globalObjects.has(intrinsicWriteRoot(node, scope) ?? ""));
  const unknownGlobalWrite = [...globalObjects].some(name => writtenIntrinsics.has(name));
  const changedRuntimeRoots = [...runtimeGuards].filter(name => globalDomWrites.has(name) ||
    (name === "document" ? documentWritten || unknownGlobalWrite : !intrinsicIntact(name)));
  if ([...writtenIntrinsics, ...globalDomWrites].some(name => name && /^(?:HTML|SVG).+Element$/.test(name)))
    changedRuntimeRoots.push("Element");
  return { webSteps, functions, exports, stars, entries, api, deadCode, dependencyFacts, securityFacts,
    ...(changedRuntimeRoots.length ? { changedRuntimeRoots } : {}),
    ...(literalArrayExports.length ? { literalArrayExports } : {}),
    ...(arrayImportEscapes.length ? { arrayImportEscapes } : {}),
    ...(changedStringIntrinsics.length ? { changedStringIntrinsics } : {}),
    securityRedactions:security.redactions, ...(mongoDriverWritten ? { mongoDriverWritten } : {}), data: data.finish(unsafe, stars), calls: [...renderCalls, ...calls] };
}

const normalize = (path: string) => path.replace(/\\/g, "/");

export function resolveCallGraph(project: ProjectAnalysis, customJsxPaths?: ReadonlySet<string>): CallGraph {
  const files = new Map(project.files.filter(f => f.callFacts).map(f => [normalize(f.path), f]));
  const functions = [...files.values()].flatMap(f => f.callFacts!.functions);
  const ids = new Set(functions.map(f => f.id));
  const functionsById = new Map(functions.map(fn => [fn.id, fn]));
  // Relative ESM specifiers only. Reuse exact project paths, support TS's
  // emitted-extension convention, and refuse ambiguous extensionless paths.
  // Explicit local path mappings are resolved before graph linking.
  const workspacePaths = new Set(project.files.map(f => normalize(f.path)));
  const parsedPaths = new Set(files.keys());
  const imports = new Map([...files].map(([path, f]) => [path, new Map(f.imports.map(i =>
    [i.source, relativeModulePath(path, i.source, workspacePaths, parsedPaths, project.aliases)]))]));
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
  const escapedArrayModules = new Set<string>();
  const escapedArrayImports = new Map<string, Set<string>>();
  const dynamicModuleEscape = project.files.some(file => (file.dependencyFacts?.unknownDynamic ?? 0) > 0);
  for (const [path, file] of files) {
    const escapes = file.callFacts!.arrayImportEscapes ?? [];
    const loaders = (file.dependencyFacts?.sites ?? []).filter(site => site.kind === "require" || site.kind === "dynamic");
    for (const item of [...escapes, ...loaders.map(site => ({ source: site.source, name: undefined }))]) {
      const target = imports.get(path)?.get(item.source) ??
        relativeModulePath(path, item.source, workspacePaths, parsedPaths, project.aliases);
      if (!target || !files.get(target)?.callFacts?.literalArrayExports?.length) continue;
      if (!item.name) {
        escapedArrayModules.add(target);
        continue;
      }
      const names = escapedArrayImports.get(target) ?? new Set<string>();
      names.add(item.name);
      escapedArrayImports.set(target, names);
    }
  }
  function importedArray(path: string, source: string, name: string) {
    const target = imports.get(path)?.get(source);
    return !!target && !dynamicModuleEscape && !escapedArrayModules.has(target) &&
      !escapedArrayImports.get(target)?.has(name) && files.get(target)?.callFacts?.literalArrayExports?.includes(name);
  }
  const edges = new Map<string, CallGraph["edges"][number]>();
  const unresolvedByCaller: Record<string, number> = Object.create(null);
  const unresolvedSites: Record<string, UnresolvedCallReason> = Object.create(null);
  const dynamicReceiverSites: Record<string, ReceiverOrigin> = Object.create(null);
  const mongoCallSites: Record<string, RecognizedCallSite> = Object.create(null);
  const stringCallSites: Record<string, RecognizedCallSite> = Object.create(null);
  const arrayCallSites: Record<string, RecognizedCallSite> = Object.create(null);
  const runtimeCallSites: Record<string, RecognizedCallSite> = Object.create(null);
  const unresolvedOtherSites: Record<string, string> = Object.create(null);
  const unresolvedArraySites: Record<string, string> = Object.create(null);
  const unresolvedStringSites: Record<string, string> = Object.create(null);
  const callResultSites: Record<string, CallResultKind> = Object.create(null);
  const entries: JourneyEntry[] = [];
  let unresolved = 0;
  function resolved(path: string, target?: Reference): Result {
    const key = JSON.stringify([path, target]);
    if (!resolvedExports.has(key)) resolvedExports.set(key, resolve(path, target, new Set(), { remaining: 2048 }));
    return resolvedExports.get(key);
  }
  const mongoPatched = [...files].some(([path, file]) =>
    file.callFacts?.mongoDriverWritten && !project.aliases?.[JSON.stringify([path, "mongodb"])]);
  const driverFrom = (path: string) => !mongoPatched && !project.aliases?.[JSON.stringify([path, "mongodb"])];
  const changedStrings = new Set([...files.values()].flatMap(file => file.callFacts!.changedStringIntrinsics ?? []));
  const stringIntrinsicIntact = (name: StringIntrinsic) => !changedStrings.has(name);
  const nativeArrayResult = (usesSplit: boolean | undefined) =>
    stringIntrinsicIntact("Array") && stringIntrinsicIntact("Object") &&
    (!usesSplit || stringIntrinsicIntact("String") && stringIntrinsicIntact("RegExp"));
  const mongoValue = createMongoValueResolver((path, target) => {
    const id = resolved(path, target);
    return id ? functionsById.get(id) : undefined;
  }, owner => functionsById.get(owner), driverFrom, () => nativeArrayResult(false) && stringIntrinsicIntact("Promise"), nativeArrayResult);
  const changedRuntime = new Set([...files.values()].flatMap(file => file.callFacts!.changedRuntimeRoots ?? []));
  const intactRuntime = (name: string) => !changedRuntime.has(name);
  const externalRuntime = (path: string, source: string) =>
    !project.aliases?.[JSON.stringify([path, source])] &&
    (source !== "react/jsx-runtime" || !customJsxPaths?.has(path));
  const runtime = createRuntimeResolver((path, target) => {
    const id = resolved(path, target);
    return id ? functionsById.get(id) : undefined;
  }, owner => functionsById.get(owner), intactRuntime, externalRuntime);
  const stringValue = createStringValueResolver((path, target) => {
    const id = resolved(path, target);
    return id ? functionsById.get(id) : undefined;
  }, owner => functionsById.get(owner), stringIntrinsicIntact, (path, proof, nullable) => {
    const value = runtime.value(path, proof);
    return value === "String" || !!nullable && value === "NullableString";
  });
  for (const [path, file] of files) for (const call of file.callFacts!.calls) {
    let to = resolved(path, call.target);
    if (!to && call.reactCache && intactRuntime("import:react") && externalRuntime(path, "react"))
      to = resolved(path, call.reactCache);
    if (!to && call.returnedCallable) {
      const factory = resolved(path, call.returnedCallable);
      const fn = factory ? functionsById.get(factory) : undefined;
      const returned = fn?.callableResult;
      if (fn && returned?.length) {
        const first = resolved(fn.path, returned[0]);
        if (first && returned.every(ref => resolved(fn.path, ref) === first)) to = first;
      }
    }
    let scheduled = call.scheduled;
    const callback = call.resultCallback;
    if (!to && callback) {
      let proven: boolean | undefined;
      if (callback.kind === "package") {
        proven = callback.source === "mongodb" && driverFrom(path);
      } else {
        const receiver = resolved(path, callback.receiver);
        const producer = receiver ? functionsById.get(receiver) : undefined;
        proven = callback.kind === "promise" ? producer?.asyncResult :
          nativeArrayResult(producer?.arrayResultUsesSplit) && (producer?.arrayResult === "sync" || callback.kind === "awaitedArray" && producer?.arrayResult === "async");
      }
      if (proven) {
        to = resolved(path, callback.target);
        scheduled = !!to;
      }
    }
    const site = callSiteKey(call.caller, call.line, call.column, call.range);
    const evidence = (target: string) => ({ target, path: file.path, line: call.line, column: call.column });
    const invocation = call.invocation;
    if (!to && invocation && invocation.guards.every(intactRuntime) &&
      (!invocation.source || externalRuntime(path, invocation.source))) {
      runtimeCallSites[site] = evidence(invocation.target);
      continue;
    }
    const text = call.stringUse;
    if (!to && text && stringIntrinsicIntact("String") && stringValue(path, text.receiver)) {
      stringCallSites[site] = evidence("String.prototype." + text.method);
      continue;
    }
    let arrayMethod: string | undefined;
    let arrayCallback: Reference | undefined;
    const array = call.arrayUse;
    if (!to && array && stringIntrinsicIntact("Array")) {
      if (array.kind === "callback") {
        if (nativeArrayResult(true)) {
          to = resolved(path, array.callback);
          scheduled = !!to;
        }
      } else {
        const proven = array.kind === "split" ?
          stringIntrinsicIntact("String") && (!array.proof.regex || stringIntrinsicIntact("RegExp")) &&
            stringValue(path, array.proof.receiver) : array.kind === "import" ?
            importedArray(path, array.source, array.name) : stringIntrinsicIntact("Object");
        if (proven) ({ method: arrayMethod, callback: arrayCallback } = array);
      }
    }
    if (!to && !arrayMethod && call.mongo) {
      const { receiver, method, callback } = call.mongo;
      const value = mongoValue(path, receiver);
      if (value === "array" && arrayMethods.has(method) && stringIntrinsicIntact("Array")) {
        arrayMethod = method;
        arrayCallback = callback;
      } else if (value && mongoMethods.get(value)?.has(method)) {
        mongoCallSites[site] = evidence("mongodb." + value + "." + method);
        continue;
      }
    }
    if (!to && arrayMethod) {
      to = resolved(path, arrayCallback);
      scheduled = !!to;
      if (!to) {
        arrayCallSites[site] = evidence("Array.prototype." + arrayMethod);
        continue;
      }
    }
    if (!to && call.runtime) {
      const target = runtime.target(path, call.runtime.receiver, call.runtime.method);
      if ((target === "Promise.prototype.catch" || target === "NodeList.forEach") && call.runtime.callback) {
        to = resolved(path, call.runtime.callback);
        scheduled = !!to;
      }
      if (target && !to) {
        runtimeCallSites[site] = evidence(target);
        continue;
      }
    }
    if (!to) {
      unresolved++;
      unresolvedByCaller[call.caller] = (unresolvedByCaller[call.caller] ?? 0) + 1;
      const source = call.target && "source" in call.target ? call.target.source : undefined;
      const external = source && !source.startsWith(".") && !source.startsWith("/") &&
        !source.startsWith("@/") && !source.startsWith("#") && !imports.get(path)?.get(source);
      unresolvedSites[site] = external ? "externalImport" : call.dynamicReceiver ? "dynamicReceiver" : "localBinding";
      if (call.receiverKind) dynamicReceiverSites[site] = call.receiverKind;
      if (call.callResultKind) callResultSites[site] = call.callResultKind;
      if (call.stringMethod) unresolvedStringSites[site] = call.stringMethod;
      if (call.arrayMethod) unresolvedArraySites[site] = call.arrayMethod;
      if (call.otherMethod) unresolvedOtherSites[site] = call.otherMethod;
      continue;
    }
    const key = JSON.stringify([call.caller, to]);
    let edge = edges.get(key);
    if (!edge) { edge = { from: call.caller, to, sites: [] }; edges.set(key, edge); }
    edge.sites.push({ line: call.line, column: call.column, ...(call.range ? { range: call.range } : {}), ...(call.render?{render:true}:{}), ...(call.dispatch ? { dispatch: true } : {}), ...(scheduled ? { scheduled: true } : {}) });
  }
  for (const [path, file] of files) for (const [index, fact] of file.callFacts!.entries.entries()) {
    const targets = fact.targets.flatMap(t => {
      const id = resolved(path, t.target);
      return id ? [{ id, label: t.label }] : [];
    });
    if (fact.kind === "export" && !targets.length) continue;
    const nextRoute=fact.kind==="export" && /^(?:src\/)?app\/(?:.*\/)?route\.[jt]sx?$/.test(path) &&
      /^Export (GET|HEAD|POST|PATCH|PUT|DELETE|OPTIONS)$/.test(fact.label);
    const nextPage=fact.label==="Export default" && /^(?:src\/)?app\/(?:.*\/)?(?:page|layout)\.[jt]sx?$/.test(path);
    entries.push({ id: JSON.stringify([path, fact.kind, fact.line, fact.column, index]),
      kind: nextRoute?"route":nextPage?"jsx":fact.kind, label: nextRoute?"Next.js "+fact.label.slice(7):nextPage?"Next.js "+path.split("/").pop():fact.label, path: file.path, line: fact.line, column: fact.column,
      targets, unresolved: fact.targets.length - targets.length,
      ...(fact.api ? { api: { ...fact.api, handlers: fact.targets.map(t => ({ label: t.label, id: resolved(path, t.target) || undefined })) } } : {}) });
  }
  // Actual top-level resolved invocation evidence, not a filename heuristic.
  const moduleIds = new Set(functions.filter(f => f.name === "(module)" && f.id === f.path + ":module").map(f => f.id));
  const moduleRoots = new Set([...edges.values()].filter(e => moduleIds.has(e.from)).map(e => e.from));
  for (const fn of functions) if (moduleRoots.has(fn.id)) entries.push({
    id: JSON.stringify([fn.id, "module"]), kind: "module", label: "Module invocation", path: fn.path,
    line: 1, column: 1, targets: [{ id: fn.id, label: "module body" }], unresolved: 0,
  });
  return { functions, edges: [...edges.values()], unresolved, unresolvedByCaller, unresolvedSites, dynamicReceiverSites, mongoCallSites, stringCallSites, arrayCallSites, runtimeCallSites, unresolvedOtherSites, unresolvedStringSites, unresolvedArraySites, callResultSites, entries };
}
