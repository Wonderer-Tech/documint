import type * as t from "@babel/types";
import type { DataSite } from "./jsDataFlow";

export type SecurityCategory="untrusted"|"sensitive";
export type SecurityRule="hardcoded-credential"|"dynamic-code"|"dynamic-sql"|"tls-disabled"|"sql"|"command"|"html"|"code"|"path"|"redirect"|"logging"|"network"|"network-url"|"response";
export interface SecuritySource extends DataSite { node:string; category:SecurityCategory; label:string; handler?:string; entry?:"route"|"event" }
export interface SecuritySink extends DataSite { node:string; rule:SecurityRule; label:string; handler?:string }
export interface SecurityDirect extends DataSite { rule:SecurityRule; label:string }
export interface SecurityFacts { state:"measured"|"limited"|"unavailable"|"not-applicable"; method:string; sources:SecuritySource[]; sinks:SecuritySink[]; direct:SecurityDirect[]; omitted:number; reason?:string }
export const MAX_DIRECT_SECURITY=500;
export function emptySecurity(state:SecurityFacts["state"],method:string,reason?:string):SecurityFacts{
  return {state,method,sources:[],sinks:[],direct:[],omitted:0,...(reason?{reason}:{})};
}
export const credentialName=(name:string|undefined):boolean=>!!name&&/(?:^|[_\-.])(?:api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|secret[_-]?key|password|passwd|passphrase|credential[s]?|secret|token|authorization|cookie)(?:$|[_\-.])/i.test(name.replace(/([a-z0-9])([A-Z])/g,"$1_$2"));
export function credentialLiteral(value:string|undefined,name?:string):boolean{
  if(!value)return false;
  // Do not retain or hash any literal. Format signatures are evidence, not
  // validity checks, and ordinary example / placeholder values are excluded.
  if(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/.test(value)||/^(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{15,}|sk-(?:proj-)?[A-Za-z0-9_-]{25,}|AKIA[A-Z0-9]{16})$/.test(value))return true;
  if(!credentialName(name)||value.length<4||value.length>65536)return false;
  const binding = name?.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  if (/^(?:password|passwd)_(?:digest|algorithm)$/.test(binding ?? "") &&
      /^(?:sha-?(?:1|224|256|384|512)|sha3-?(?:224|256|384|512))$/i.test(value)) return false;
  if (/^(?:session_cookie|session_cookie_name)$/.test(binding ?? "") &&
      /^[a-z][a-z0-9]*(?:[_-][a-z][a-z0-9]*)*[_-]session$/.test(value)) return false;
  if(/^(?:\s*|null|none|undefined|true|false|redacted|masked|placeholder|\*+|x+|\.{2,}|<[^>]+>|\$\{[^}]+\}|\$[A-Z_][A-Z_0-9]*|(?:your|example|dummy|sample|test|fake|insert|replace)[-_ ]*(?:api[-_ ]?key|token|secret|password|value|credential)?(?:[-_ ]*here)?|process\.env\..+)$/i.test(value.trim()))return false;
  return true;
}
export function propertyName(node:t.Node|null|undefined,computed=false):string|undefined{
  if(node?.type==="Identifier"&&!computed)return node.name;
  if(node?.type==="StringLiteral")return node.value;
}
export function securityLiteral(n:t.Node|null|undefined):string|undefined{
  if(n?.type==="StringLiteral")return n.value;
  if(n?.type==="TemplateLiteral"&&!n.expressions.length)return n.quasis[0]?.value.cooked??undefined;
}
const member=(n:t.Node|null|undefined):n is t.MemberExpression|t.OptionalMemberExpression=>n?.type==="MemberExpression"||n?.type==="OptionalMemberExpression";
const prop=(n:t.Node|null|undefined)=>member(n)?propertyName(n.property,n.computed):undefined;
export interface ApiOrigin { module:string; api:string }
interface Context<S>{
  global(name:string,scope:S):boolean;
  origin(node:t.Node,scope:S):ApiOrigin|undefined;
  parameter(node:t.Node,scope:S,owner:string,kind:"request"|"response"):boolean;
  anchor(node:t.Node,scope:S,owner:string):string|undefined;
  transform(input:t.Node,call:t.CallExpression|t.OptionalCallExpression,scope:S,owner:string):void;
  domElement(node:t.Node,scope:S):boolean;
}
interface Observation<S>{node:t.Node;scope:S;owner:string;parent?:t.Node}
const drivers=new Set(["pg","mysql","mysql2","mysql2/promise","sqlite3","better-sqlite3","node:sqlite"]);
const fsModules=new Set(["fs","node:fs","fs/promises","node:fs/promises"]);
const commandModules=new Set(["child_process","node:child_process"]);
const sqlMethods=new Set(["query","execute","exec","run","get","all","prepare"]);
const fsMethods=new Set(["readFile","readFileSync","writeFile","writeFileSync","appendFile","appendFileSync","createReadStream","createWriteStream","unlink","unlinkSync","rm","rmSync","readdir","readdirSync","open","openSync"]);
const networkModules=new Set(["axios","node-fetch","undici","got"]);
const logMethods=new Set(["log","info","warn","error","debug","trace","dir","table"]);
function literalBindingName(n:t.Node,parent:t.Node|undefined):string|undefined{
  if(parent?.type==="AssignmentPattern"&&parent.right===n&&parent.left.type==="Identifier")return parent.left.name;
  if(parent?.type==="VariableDeclarator"&&parent.init===n&&parent.id.type==="Identifier")return parent.id.name;
  if(parent?.type==="ObjectProperty"&&parent.value===n)return propertyName(parent.key,parent.computed);
  if(parent?.type==="AssignmentExpression"&&parent.right===n)return parent.left.type==="Identifier"?parent.left.name:prop(parent.left);
  if((parent?.type==="ClassProperty"||parent?.type==="ClassAccessorProperty")&&parent.value===n)return propertyName(parent.key,parent.computed);
}
function composed(n:t.Node):boolean{
  return n.type==="TemplateLiteral"&&n.expressions.length>0||n.type==="BinaryExpression"&&n.operator==="+";
}
export class SecurityCollector<S>{
  private observations:Observation<S>[]=[];
  readonly redactions:{start:number;end:number}[]=[];
  constructor(private path:string){}
  observe(node:t.Node,scope:S,owner:string,parent?:t.Node){
    if(["StringLiteral","TemplateLiteral","MemberExpression","OptionalMemberExpression","CallExpression","OptionalCallExpression","NewExpression","AssignmentExpression","JSXAttribute","ObjectProperty"].includes(node.type))
      this.observations.push({node,scope,owner,parent});
  }
  finish(ctx:Context<S>,unsafe:boolean,parameters:{node:string;owner:string;line:number;column:number;entry:"route"|"event"}[]):SecurityFacts{
    const result=emptySecurity(unsafe?"limited":"measured","Babel AST + scope-aware data graph",unsafe?"Dynamic scope (eval/with): value-flow tracking unavailable for this file; direct checks remain.":undefined);
    const site=(n:t.Node):DataSite=>({path:this.path,line:n.loc?.start.line??1,column:(n.loc?.start.column??0)+1});
    const direct=(n:t.Node,rule:SecurityRule,label:string)=>{if(result.direct.length<MAX_DIRECT_SECURITY)result.direct.push({...site(n),rule,label});else result.omitted++;};
    const source=(n:t.Node,o:Observation<S>,category:SecurityCategory,label:string,handler?:string)=>{
      if(unsafe)return;const node=ctx.anchor(n,o.scope,o.owner);if(node)result.sources.push({...site(n),node,category,label,...(handler?{handler,entry:"route" as const}:{})});
    };
    const sink=(n:t.Node|undefined,o:Observation<S>,rule:SecurityRule,label:string,handler?:string)=>{
      if(!n||n.type==="SpreadElement"||n.type==="ArgumentPlaceholder"||unsafe)return;
      const node=ctx.anchor(n,o.scope,o.owner);if(node)result.sinks.push({...site(o.node),node,rule,label,...(handler?{handler}:{})});
    };
    if(!unsafe)for(const p of parameters)result.sources.push({path:this.path,line:p.line,column:p.column,node:p.node,category:"untrusted",label:p.entry==="route"?"HTTP request (aggregate)":"Browser event (aggregate)",handler:p.owner,entry:p.entry});
    for(const o of this.observations){
      const {node:n,parent,scope,owner}=o;
      const isGlobal=(x:t.Node|undefined,name:string)=>x?.type==="Identifier"&&x.name===name&&ctx.global(name,scope);
      const globalMember=(x:t.Node|undefined,name:string,p:string)=>member(x)&&isGlobal(x.object,name)&&prop(x)===p;
      const response=(x:t.Node,depth=0):boolean=>ctx.parameter(x,scope,owner,"response")||depth<6&&x.type==="CallExpression"&&member(x.callee)&&["status","type","set","header"].includes(prop(x.callee)??"")&&response(x.callee.object,depth+1);
      const requestRoot=(x:t.Node,depth=0):boolean=>ctx.parameter(x,scope,owner,"request")||depth<6&&member(x)&&requestRoot(x.object,depth+1);
      const literal=securityLiteral(n);
      if(literal!==undefined&&credentialLiteral(literal,literalBindingName(n,parent))){
        if(n.start!=null&&n.end!=null)this.redactions.push({start:n.start,end:n.end});
        direct(n,"hardcoded-credential","Credential-like literal in source (value redacted)");
        source(n,o,"sensitive","Hardcoded credential-like value");
      }
      if(member(n)){
        const name=prop(n);
        if(name&&credentialName(name)&&(globalMember(n.object,"process","env")||member(n.object)&&n.object.object.type==="MetaProperty"&&n.object.object.meta.name==="import"&&n.object.object.property.name==="meta"&&prop(n.object)==="env"))
          source(n,o,"sensitive","Credential-like environment value");
        if(name&&credentialName(name)&&requestRoot(n.object))source(n,o,"sensitive","Credential-like HTTP request field",owner);
        if(name==="argv"&&isGlobal(n.object,"process"))source(n,o,"untrusted","Command-line arguments");
        if(name==="cookie"&&isGlobal(n.object,"document"))source(n,o,"sensitive","Browser cookie");
        if(name&&["search","hash","href"].includes(name)&&(isGlobal(n.object,"location")||globalMember(n.object,"window","location")))source(n,o,"untrusted","Browser URL input");
        if(name&&["URL","documentURI","referrer"].includes(name)&&isGlobal(n.object,"document"))source(n,o,"untrusted","Browser document URL");
        if(name==="value"&&(ctx.domElement(n.object,scope)||n.object.type==="CallExpression"&&member(n.object.callee)&&isGlobal(n.object.callee.object,"document")&&["getElementById","querySelector"].includes(prop(n.object.callee)??"")))source(n,o,"untrusted","Browser form input");
      }
      if(n.type==="ObjectProperty"&&propertyName(n.key,n.computed)==="rejectUnauthorized"&&n.value.type==="BooleanLiteral"&&!n.value.value)
        direct(n,"tls-disabled","TLS certificate verification disabled (configuration candidate)");
      if(n.type==="AssignmentExpression"&&member(n.left)){
        if(["innerHTML","outerHTML"].includes(prop(n.left)??""))sink(n.right,o,"html","HTML-producing property write (receiver not verified)");
        if(prop(n.left)==="NODE_TLS_REJECT_UNAUTHORIZED"&&globalMember(n.left.object,"process","env")&&securityLiteral(n.right)==="0")direct(n,"tls-disabled","Node TLS verification disabled");
      }
      if(n.type==="JSXAttribute"&&n.name.type==="JSXIdentifier"&&n.name.name==="dangerouslySetInnerHTML"&&n.value?.type==="JSXExpressionContainer"&&n.value.expression.type!=="JSXEmptyExpression")
        sink(n.value.expression,o,"html","JSX dangerouslySetInnerHTML");
      if(n.type!=="CallExpression"&&n.type!=="OptionalCallExpression"&&n.type!=="NewExpression")continue;
      const callee=n.callee,method=prop(callee),origin=ctx.origin(callee,scope);
      const first=n.arguments[0],argument=(i:number)=>n.arguments[i];
      const all=(rule:SecurityRule,label:string,start=0,handler?:string)=>{for(let i=start;i<n.arguments.length;i++)sink(argument(i),o,rule,label,handler);};
      const api=origin?.api.split(".").pop();
      // Explicit, unshadowed value transformations. These do not prove
      // validation/sanitization in any later sink context.
      if(!unsafe&&n.type!=="NewExpression"&&first&&first.type!=="SpreadElement"&&first.type!=="ArgumentPlaceholder"&&
        (["String","encodeURIComponent","decodeURIComponent","encodeURI","decodeURI"].some(name=>isGlobal(callee,name))||
         member(callee)&&isGlobal(callee.object,"JSON")&&["stringify","parse"].includes(method??"")))
        ctx.transform(first,n,scope,owner);
      if(isGlobal(callee,"eval")||isGlobal(callee,"Function")){
        if(n.arguments.some(a=>securityLiteral(a)===undefined))direct(n,"dynamic-code","Dynamic code evaluation (review input and execution context)");
        all("code","Dynamic code evaluation");
      }
      if(origin&&commandModules.has(origin.module)&&["exec","execSync"].includes(api??""))sink(first,o,"command","Shell command argument");
      // Exact package origin; first query-string argument only. Bind values
      // supplied as separate parameters are not considered SQL text.
      if(origin&&drivers.has(origin.module)&&sqlMethods.has(api??"")){
        sink(first,o,"sql","Database SQL text");
        if(first&&composed(first))direct(n,"dynamic-sql","Dynamically composed SQL text (review parameterization)");
      }
      if(method&&["$queryRawUnsafe","$executeRawUnsafe"].includes(method)){
        sink(first,o,"sql","Unsafe raw SQL API syntax (receiver not verified)");
        if(first&&composed(first))direct(n,"dynamic-sql","Dynamically composed raw SQL (receiver not verified)");
      }
      if(origin&&fsModules.has(origin.module)&&fsMethods.has(api??""))sink(first,o,"path","Filesystem path argument");
      if(member(callee)&&method){
        if(isGlobal(callee.object,"console")&&logMethods.has(method))all("logging","Console logging");
        if(method==="insertAdjacentHTML")sink(argument(1),o,"html","HTML insertion API syntax (receiver not verified)");
        if(response(callee.object)){
          if(["send","json","end"].includes(method))all("response","HTTP response",0,owner);
          if(method==="send")sink(first,o,"html","HTTP response body (HTML context may vary)",owner);
          if(method==="redirect")sink(n.arguments.length>1?argument(1):first,o,"redirect","HTTP redirect destination",owner);
        }
        if(["getItem"].includes(method)&&(isGlobal(callee.object,"localStorage")||isGlobal(callee.object,"sessionStorage"))&&credentialName(securityLiteral(first)))source(n,o,"sensitive","Credential-like browser storage value");
      }
      if(isGlobal(callee,"fetch")||origin&&networkModules.has(origin.module)){
        // Restrict origin to direct call or common HTTP methods; do not treat
        // client factories / interceptors as requests.
        if(!origin||["default","*","fetch","request","get","post","put","patch","delete","head","options","axios"].includes(api??"")){
          all("network","Outbound HTTP request");
          if(api!=="request")sink(first,o,"network-url","Outbound HTTP destination");
        }
      }
    }
    const dedupe=<T extends SecurityDirect|SecuritySource|SecuritySink>(rows:T[])=>{
      const seen=new Set<string>();
      return rows.filter(r=>{const k=JSON.stringify(r);if(seen.has(k))return false;seen.add(k);return true;});
    };
    result.sources=dedupe(result.sources);result.sinks=dedupe(result.sinks);result.direct=dedupe(result.direct);
    return result;
  }
}
