import { HTTP_METHODS, safeApiName, safeApiPattern, type HttpMethod, type ApiRequestEvidence,
  type ApiResponseEvidence, type ApiField, type ApiRouter, type ApiRouterRef } from "../analyzer/apiEvidence";
import type { ProjectAnalysis } from "../analyzer/sourceAnalyzer";
import { relativeModulePath } from "../analyzer/jsModuleResolution";
import { withLanguageTree } from "../analyzer/languageFlows";
import type { WorkspaceFile } from "../types";
import type { Node } from "web-tree-sitter";
import type { IncrementalDocumentation } from "./incrementalDocumentation";

export interface ApiHandler {
  label: string; id?: string; name?: string; file?: string; line?: number;
  request: ApiRequestEvidence[]; responses: ApiResponseEvidence[];
}
export interface ApiOperation {
  id: string;
  origin: "Next.js" | "Express" | "OpenAPI" | "Swagger";
  method: HttpMethod;
  pattern?: string;
  mountedPatterns: string[];
  router?: "app" | "router";
  file: string;
  line: number;
  journeyId?: string;
  handlers: ApiHandler[];
  request: ApiRequestEvidence[];
  responses: ApiResponseEvidence[];
  matches: string[];
}
export interface ApiExplorer { operations: ApiOperation[]; unavailableContracts: number }
const normalize = (s: string) => s.replace(/\\/g, "/");
const join = (prefix: string, path: string) => prefix.replace(/\/$/, "") + path;
const byId = (a: {id:string}, b:{id:string}) => a.id.localeCompare(b.id);

export function expressOperations(project: ProjectAnalysis): ApiOperation[] {
  const graph = project.callGraph;
  if (!graph) return [];
  const sources = new Map(project.files.filter(f => f.callFacts).map(f => [normalize(f.path),f]));
  const paths = new Set(project.files.map(f => normalize(f.path))), parsed = new Set(sources.keys());
  const routers = new Map<string,ApiRouter>();
  const functions = new Map(graph.functions.map(f => [f.id,f]));
  const handlers = new Map(project.files.flatMap(f => f.callFacts?.api?.handlers ?? []).map(h => [h.id,h]));
  const routes = graph.entries.filter(e => e.api);
  for (const entry of routes) routers.set(entry.api!.router.id,entry.api!.router);
  for (const f of sources.values()) for (const mount of f.callFacts?.api?.mounts ?? []) routers.set(mount.parent.id,mount.parent);
  const exports = new Map([...sources].map(([p,f]) => [p,new Map(f.callFacts?.api?.exports.map(e => [e.name,e.router]) ?? [])]));
  function resolve(path: string, ref: ApiRouterRef, seen = new Set<string>()): string | undefined {
    if ("id" in ref) return routers.has(ref.id) ? ref.id : undefined;
    const next = relativeModulePath(path,ref.source,paths,parsed, project.aliases);
    if (!next) return;
    const key = JSON.stringify([next,ref.name]);
    if (seen.size >= 128 || seen.has(key)) return;
    seen.add(key);
    const candidate = exports.get(next)?.get(ref.name);
    return candidate ? resolve(next,candidate,seen) : undefined;
  }
  const incoming = new Map<string,{parent:string;prefix:string}[]>();
  for (const [path,file] of sources) for (const mount of file.callFacts?.api?.mounts ?? []) {
    const child = resolve(path,mount.child);
    if (!child) continue;
    if (!incoming.has(child)) incoming.set(child,[]);
    incoming.get(child)!.push({parent:mount.parent.id,prefix:mount.prefix});
  }
  function mounted(id: string, visited = new Set<string>(), budget = {left:2048}): string[] {
    if (visited.size >= 64 || visited.has(id) || --budget.left < 0) return [];
    visited.add(id);
    const result = new Set<string>();
    if (routers.get(id)?.kind === "app") result.add("");
    for (const mount of incoming.get(id) ?? []) {
      for (const parent of mounted(mount.parent,visited,budget)) {
        const prefix = join(parent,mount.prefix);
        if (prefix.length <= 512) result.add(prefix);
        if (result.size >= 64) break;
      }
      if (result.size >= 64 || budget.left <= 0) break;
    }
    visited.delete(id);
    return [...result].sort();
  }
  return routes.map(entry => {
    const api = entry.api!;
    const pattern = api.pattern;
    const mountedPatterns = pattern ? [...new Set(mounted(api.router.id).map(prefix => join(prefix,pattern)))].sort() : [];
    const request: ApiRequestEvidence[] = [];
    // Parameters in the actual registered template are evidence of names,
    // not schema type/validation requirements.
    for (const name of new Set([pattern ?? "", ...mountedPatterns].flatMap(p=>[...p.matchAll(/:([A-Za-z_]\w*)/g)].map(m=>m[1]))))
      request.push({location:"path",name});
    const resolvedHandlers = api.handlers.map(h => {
      const fn = h.id ? functions.get(h.id) : undefined;
      const facts = h.id ? handlers.get(h.id) : undefined;
      return {label:h.label,id:h.id,name:fn?.name,file:fn?.path,line:fn?.line,
        request:facts?.request ?? [],responses:facts?.responses ?? []};
    });
    return {id:"express:"+entry.id,origin:"Express",method:api.method,pattern,mountedPatterns,router:api.router.kind,
      file:entry.path,line:entry.line,journeyId:entry.id,handlers:resolvedHandlers,request,responses:[],matches:[]};
  });
}

// Strict bounded YAML conversion from the packaged grammar. Only ordinary
// mappings, sequences and primitive scalars are accepted; no tags, aliases,
// merge keys, executable constructors, or external references are evaluated.
function yamlObject(root: Node): { value: unknown; lines: WeakMap<object,number> } {
  const lines = new WeakMap<object,number>();
  let budget = 120000;
  const mapping = new Set(["block_mapping","flow_mapping"]);
  const sequence = new Set(["block_sequence","flow_sequence"]);
  const wrappers = new Set(["stream","document","block_node","flow_node","block_sequence_item","plain_scalar"]);
  function convert(node: Node,depth=0): unknown {
    if (--budget < 0 || depth > 64) throw new Error("YAML complexity limit");
    const children = node.namedChildren.filter(n => n.type !== "comment");
    if (wrappers.has(node.type)) return children.length === 1 ? convert(children[0],depth+1) : undefined;
    if (mapping.has(node.type)) {
      const obj: Record<string,unknown> = Object.create(null);
      lines.set(obj,node.startPosition.row+1);
      for (const pair of children) {
        if (!["block_mapping_pair","flow_pair"].includes(pair.type)) continue;
        const keyNode = pair.childForFieldName("key"), valueNode = pair.childForFieldName("value");
        if (!keyNode) continue;
        const key = convert(keyNode,depth+1);
        if (typeof key !== "string" && typeof key !== "number") continue;
        if (key === "<<" || Object.prototype.hasOwnProperty.call(obj,String(key))) throw new Error("Unsupported or duplicate YAML key");
        obj[String(key)] = valueNode ? convert(valueNode,depth+1) : undefined;
        const value = obj[String(key)];
        if (value && typeof value === "object") lines.set(value,pair.startPosition.row+1);
      }
      return obj;
    }
    if (sequence.has(node.type)) return children.map(c=>convert(c,depth+1));
    switch(node.type) {
      case "string_scalar": case "float_scalar": return node.text;
      case "integer_scalar": return /^\d+$/.test(node.text) ? Number(node.text) : undefined;
      case "boolean_scalar": return node.text === "true" ? true : node.text === "false" ? false : undefined;
      case "single_quote_scalar": return node.text.slice(1,-1).replace(/''/g,"'");
      case "double_quote_scalar": try { return JSON.parse(node.text); } catch { return undefined; }
    }
  }
  if (root.hasError) throw new Error("Invalid YAML");
  return {value:convert(root),lines};
}
type Dict = Record<string,any>;
const object = (v: unknown): Dict | undefined => v && typeof v === "object" && !Array.isArray(v) ? v as Dict : undefined;
const map = (v: unknown): Dict => object(v) ?? Object.create(null);
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const schemaType = (v: unknown) => typeof v === "string" && ["object","array","string","number","integer","boolean","null","file"].includes(v) ? v : undefined;
const mediaType = (v: string) => /^[\w.+-]+\/[\w.+*-]+$/.test(v) && v.length <= 100 ? v : undefined;
const status = (v: string) => /^(?:[1-5]\d\d|[1-5]XX|default)$/.test(v) ? v : undefined;

function contractOperations(file: WorkspaceFile, root: unknown, lines?: WeakMap<object,number>): ApiOperation[] {
  const doc = object(root);
  if (!doc) return [];
  const origin = typeof doc.openapi === "string" && /^3\.\d+\.\d+/.test(doc.openapi) ? "OpenAPI" :
    doc.swagger === "2.0" ? "Swagger" : undefined;
  if (!origin || !object(doc.paths)) return [];
  // Local JSON pointer resolution only, bounded/cycle-safe. A reference
  // cannot read files, request network resources or traverse prototypes.
  function deref(value: unknown,seen = new Set<string>()): Dict | undefined {
    const obj = object(value);
    if (!obj) return;
    if (typeof obj.$ref !== "string") return obj;
    const ref = obj.$ref;
    if (!ref.startsWith("#/") || seen.has(ref) || seen.size >= 32) return;
    seen.add(ref);
    let target: unknown = doc;
    for (const token of ref.slice(2).split("/")) {
      const key = token.replace(/~1/g,"/").replace(/~0/g,"~");
      if (!object(target) || !Object.prototype.hasOwnProperty.call(target,key)) return;
      target = (target as Dict)[key];
    }
    return deref(target,seen);
  }
  function shape(value: unknown): {type?:string;fields?:ApiField[]} {
    const schema = deref(value);
    if (!schema) return {};
    const required = new Set(array(schema.required).filter(v=>typeof v === "string"));
    const properties = Object.entries(map(schema.properties)).flatMap(([name,value]) => {
      if (!safeApiName(name)) return [];
      return [{name,type:schemaType(deref(value)?.type),required:required.has(name)}];
    });
    return {type:schemaType(schema.type), ...(properties.length ? {fields:properties} : {})};
  }
  const operations: ApiOperation[] = [];
  for (const [rawPattern,rawPath] of Object.entries(doc.paths)) {
    const pattern = safeApiPattern(rawPattern);
    const path = deref(rawPath);
    if (!pattern || !path) continue;
    for (const [verb,rawOperation] of Object.entries(path)) {
      const method = verb.toUpperCase() as HttpMethod;
      if (verb !== verb.toLowerCase() || method === "ALL" || !HTTP_METHODS.includes(method)) continue;
      const operation = deref(rawOperation);
      if (!operation) continue;
      const request: ApiRequestEvidence[] = [], responses: ApiResponseEvidence[] = [];
      const parameters = new Map<string,ApiRequestEvidence>();
      for (const param of [...array(path.parameters),...array(operation.parameters)]) {
        const p = deref(param);
        const name = safeApiName(p?.name);
        const location = p?.in === "formData" ? "body" : p?.in;
        if (!name || !["path","query","header","cookie","body"].includes(location)) continue;
        parameters.set(JSON.stringify([location,name]),{location,name,required:typeof p!.required === "boolean" ? p!.required : undefined,
          ...shape(p!.schema ?? p)});
      }
      request.push(...parameters.values());
      const body = deref(operation.requestBody);
      for (const [media,value] of Object.entries(map(body?.content))) {
        const format = mediaType(media);
        if (format) request.push({location:"body",media:format,required:typeof body?.required === "boolean" ? body.required : undefined,...shape(object(value)?.schema)});
      }
      for (const [code,raw] of Object.entries(map(operation.responses))) {
        const s = status(code), response = deref(raw);
        if (!s) continue;
        const content = Object.entries(map(response?.content));
        if (!content.length) responses.push({method:"declared",status:s,...shape(response?.schema)});
        else for (const [media,value] of content) {
          const format = mediaType(media);
          if (format) responses.push({method:"declared",status:s,media:format,...shape(object(value)?.schema)});
        }
      }
      operations.push({id:JSON.stringify([origin,file.path,method,pattern]),origin,method,pattern,mountedPatterns:[],
        file:file.path,line:lines?.get(object(rawOperation) ?? operation) ?? 1,handlers:[],request,responses,matches:[]});
    }
  }
  return operations;
}

export async function extractApiContract(file: WorkspaceFile): Promise<ApiOperation[]> {
  if (!/\.(?:json|ya?ml)$/i.test(file.path) || !/\b(?:openapi|swagger)\b/.test(file.content)) return [];
  if (/\.json$/i.test(file.path)) {
    const value = JSON.parse(file.content);
    // The parsed JSON supplies values; the existing grammar supplies source
    // positions. A missing grammar must not make a valid contract disappear.
    const lines = new WeakMap<object,number>();
    try {
      await withLanguageTree(file,"json",root=>{
        function pairs(node: Node | null | undefined) {
          return node?.type === "object" ? node.namedChildren.filter(n=>n.type === "pair") : [];
        }
        const key = (pair: Node): string => JSON.parse(pair.childForFieldName("key")!.text);
        const paths = pairs(root.namedChildren[0]).find(pair=>key(pair)==="paths");
        for (const path of pairs(paths?.childForFieldName("value"))) {
          const rawPath = map(object(value)?.paths)[key(path)];
          for (const op of pairs(path.childForFieldName("value"))) {
            const raw = object(object(rawPath)?.[key(op)]);
            if (raw) lines.set(raw,op.startPosition.row+1);
          }
        }
      });
    } catch { /* valid JSON still has a file-level source link */ }
    return contractOperations(file,value,lines);
  }
  return withLanguageTree(file,"yaml",root=>{
    const {value,lines} = yamlObject(root);
    return contractOperations(file,value,lines);
  });
}

function nextOperations(project: ProjectAnalysis): ApiOperation[] {
  const graph=project.callGraph;
  if(!graph)return [];
  const functions=new Map(graph.functions.map(f=>[f.id,f]));
  const handlers=new Map(project.files.flatMap(f=>f.callFacts?.api?.handlers??[]).map(h=>[h.id,h]));
  const operations:ApiOperation[]=[];
  for(const entry of graph.entries){
    if(entry.kind!=="route" || !entry.label.startsWith("Next.js "))continue;
    const method=entry.label.slice(8) as HttpMethod;
    const parts=normalize(entry.path).replace(/^(?:src\/)?app\//,"").split("/").slice(0,-1);
    if(parts.some(p=>p.startsWith("_")||p.startsWith("(.")))continue;
    const pattern="/"+parts.filter(p=>!/^\(.*\)$/.test(p)&&!p.startsWith("@")).join("/");
    const request:ApiRequestEvidence[]=[];
    for(const part of parts){
      const param=/^\[\[?(\.\.\.)?([\w-]+)\]\]?$/.exec(part);
      if(param)request.push({location:"path",name:param[2],required:!part.startsWith("[["),type:param[1]?"string[]":"string"});
    }
    const chain=entry.targets.map(({id,label})=>{
      const fn=functions.get(id), evidence=handlers.get(id);
      return {id,label,name:fn?.name,file:fn?.path,line:fn?.line,request:evidence?.request??[],responses:evidence?.responses??[]};
    });
    operations.push({id:"next:"+entry.id,origin:"Next.js",method,pattern,mountedPatterns:[pattern],
      file:entry.path,line:entry.line,journeyId:entry.id,handlers:chain,request,responses:[],matches:[]});
  }
  return operations;
}

export async function buildApiExplorer(project: ProjectAnalysis, files: WorkspaceFile[] = [],
  cancelled = () => false, incremental?: IncrementalDocumentation): Promise<ApiExplorer> {
  const operations = [...expressOperations(project),...nextOperations(project)]; let unavailableContracts = 0;
  for (const file of files) {
    if (cancelled()) break;
    if (!/\.(?:json|ya?ml)$/i.test(file.path) || !/\b(?:openapi|swagger)\b/.test(file.content)) continue;
    try {
      const contracts = incremental ? await incremental.apiContracts(file,()=>extractApiContract(file)) : await extractApiContract(file);
      operations.push(...contracts);
    } catch { unavailableContracts++; }
  }
  // Suggest structural matches, never assert the contract is implemented.
  const template = (path:string) => path.replace(/\[([\w-]+)\]/g,"{$1}").replace(/:([A-Za-z_]\w*)/g,"{$1}");
  const source = new Map<string,ApiOperation[]>();
  for (const op of operations) if (op.origin === "Express" || op.origin === "Next.js") for (const path of op.mountedPatterns) {
    const key = op.method+" "+template(path);
    if (!source.has(key)) source.set(key,[]);
    source.get(key)!.push(op);
  }
  for (const op of operations) if (op.origin !== "Express" && op.origin !== "Next.js" && op.pattern) {
    for (const match of source.get(op.method+" "+op.pattern) ?? []) {
      if (!op.matches.includes(match.id)) op.matches.push(match.id);
      if (!match.matches.includes(op.id)) match.matches.push(op.id);
    }
  }
  operations.sort((a,b)=> (a.pattern ?? "").localeCompare(b.pattern ?? "") || a.method.localeCompare(b.method) || byId(a,b));
  return {operations,unavailableContracts};
}
