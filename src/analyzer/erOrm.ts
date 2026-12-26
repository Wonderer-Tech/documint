import type * as t from "@babel/types";
import { VISITOR_KEYS } from "@babel/types";
import type { WorkspaceFile } from "../types";
import { parseSource } from "./typescriptSourceAnalyzer";
import { emptyErFacts, erId, erName, type ErEntity, type ErFacts, type ErReference } from "./erEvidence";

type Import = { source:string; name:string };
const line=(n:t.Node)=>n.loc?.start.line??1;
function prop(n:t.Node|undefined|null):string|undefined {
  return n?.type==="Identifier"?erName(n.name):n?.type==="StringLiteral"?erName(n.value):undefined;
}
function literal(n:t.Node|undefined|null){return n?.type==="StringLiteral"?erName(n.value):undefined;}
function unwrap(n:t.Node|undefined|null):t.Node|undefined {
  while(n&&(n.type==="TSAsExpression"||n.type==="TSSatisfiesExpression"||n.type==="TSNonNullExpression"||n.type==="ParenthesizedExpression"))n=n.expression;
  return n??undefined;
}
const bool=(n:t.Node|undefined)=>n?.type==="BooleanLiteral"?n.value:undefined;
function object(n:t.Node|undefined|null):{name:string;value:t.Node;node:t.Node}[]{
  n=unwrap(n);if(n?.type!=="ObjectExpression")return [];
  return n.properties.flatMap(p=>{const key=p.type==="ObjectProperty"&&!p.computed?prop(p.key):undefined;
    return key&&p.type==="ObjectProperty"?[{name:key,value:p.value,node:p}]:[];});
}
function member(n:t.Node|undefined):{base:string;name:string}|undefined {
  if(n?.type!=="MemberExpression"||n.computed||n.object.type!=="Identifier")return;
  const name=prop(n.property);return name?{base:n.object.name,name}:undefined;
}
const DRIZZLE=new Set(["drizzle-orm/pg-core","drizzle-orm/mysql-core","drizzle-orm/sqlite-core"]);
const tableBuilders=new Set(["pgTable","mysqlTable","sqliteTable"]);
const columnBuilders=new Set(["text","varchar","char","integer","int","serial","bigserial","bigint","smallint","boolean","real","doublePrecision","float","numeric","decimal","uuid","timestamp","date","time","json","jsonb","blob","binary","varbinary","bit","tinyint","mediumint","smallserial","customType","vector"]);
export function extractErOrm(file:WorkspaceFile):ErFacts {
  const result=emptyErFacts();
  if(!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file.path)||!/(?:drizzle-orm|mongoose)/.test(file.content))return result;
  const parsed=parseSource(file);if(!parsed||parsed.end!==file.content.length||(parsed as t.File & {errors?:unknown[]}).errors?.length)throw Error("Incomplete ORM syntax");
  const imports=new Map<string,Import>(),decls=new Map<string,t.Node>(),exports=new Map<string,string[]>();
  const written=new Set<string>(),bindings=new Set<string>();
  function record(name:string,node:t.Node){if(bindings.has(name))written.add(name);bindings.add(name);decls.set(name,node);}
  function exported(local:string,name:string){const names=exports.get(local)??[];names.push(name);exports.set(local,names);}
  for(const stmt of parsed.program.body){
    if(stmt.type==="ImportDeclaration"&&stmt.importKind!=="type"){
      for(const s of stmt.specifiers){
        if(s.type==="ImportSpecifier"&&s.importKind==="type")continue;
        const name=s.type==="ImportSpecifier"?prop(s.imported):s.type==="ImportDefaultSpecifier"?"default":"*";
        if(name){if(bindings.has(s.local.name))written.add(s.local.name);bindings.add(s.local.name);imports.set(s.local.name,{source:stmt.source.value,name});}
      }
    }
    const d=stmt.type==="ExportNamedDeclaration"?stmt.declaration:stmt;
    if(d?.type==="VariableDeclaration"&&d.kind==="const")for(const v of d.declarations){
      if(v.id.type!=="Identifier"||!v.init)continue;
      record(v.id.name,v.init);if(stmt.type==="ExportNamedDeclaration")exported(v.id.name,v.id.name);
    }
    if(stmt.type==="ExportNamedDeclaration"&&!stmt.source)for(const e of stmt.specifiers)if(e.type==="ExportSpecifier"){
      const name=prop(e.exported);if(name)exported(prop(e.local)!,name);
    }
    if(stmt.type==="ExportDefaultDeclaration"&&stmt.declaration.type==="Identifier")exported(stmt.declaration.name,"default");
  }
  // Mutation invalidates static bindings. Conservative across nested scopes;
  // a shadowed write may hide evidence rather than invent a relation.
  const stack:t.Node[]=[parsed.program];
  function mark(n:t.Node|undefined|null){
    if(!n)return;if(n.type==="Identifier")written.add(n.name);
    else if(n.type==="MemberExpression")mark(n.object);
    else if(n.type==="ObjectPattern")for(const p of n.properties)mark(p.type==="RestElement"?p.argument:p.value);
    else if(n.type==="ArrayPattern")for(const v of n.elements)mark(v);
    else if(n.type==="AssignmentPattern")mark(n.left);
    else if(n.type==="RestElement")mark(n.argument);
  }
  while(stack.length){const n=stack.pop()!;
    if(n.type==="AssignmentExpression")mark(n.left);
    if(n.type==="UpdateExpression"||n.type==="UnaryExpression"&&n.operator==="delete")mark(n.argument);
    for(const k of VISITOR_KEYS[n.type]??[]){const v=(n as any)[k];if(Array.isArray(v))for(const c of v){if(c?.type)stack.push(c);}else if(v?.type)stack.push(v);}
  }
  function imported(n:t.Node|undefined):Import|undefined{
    if(n?.type==="Identifier"&&!written.has(n.name))return imports.get(n.name);
    const m=member(n);if(!m||written.has(m.base))return;
    const im=imports.get(m.base);if(im&&(im.name==="*"||im.name==="default"&&im.source==="mongoose"))return {source:im.source,name:m.name};
  }
  function entity(format:ErEntity["format"],name:string,binding:string,n:t.Node):ErEntity{
    const site={file:file.path,line:line(n)};
    return {format,name,binding,exports:exports.get(binding)??[],site,id:erId(format,file.path,site.line,name),fields:[],keys:[],references:[]};
  }
  function target(n:t.Node|undefined):ErReference["targetBinding"]{
    if(n?.type!=="Identifier"||written.has(n.name))return;
    const im=imports.get(n.name);return im?{source:im.source,name:im.name}:decls.has(n.name)?{name:n.name}:undefined;
  }
  function chain(n:t.Node):{base:t.CallExpression;calls:{name:string;node:t.CallExpression}[]}|undefined{
    const calls:{name:string;node:t.CallExpression}[]=[];let v=unwrap(n);
    while(v?.type==="CallExpression"){
      const c=v.callee;if(c.type!=="MemberExpression"||c.computed||c.object.type!=="CallExpression")return {base:v,calls};
      const name=prop(c.property);if(!name)return;
      calls.unshift({name,node:v});v=c.object;
    }
  }
  for(const [binding,raw] of decls){
    if(written.has(binding))continue;
    const n=unwrap(raw);if(n?.type!=="CallExpression")continue;
    const im=imported(n.callee);const name=literal(n.arguments[0]);if(!im||!name)continue;
    if(DRIZZLE.has(im.source)&&tableBuilders.has(im.name)){
      const e=entity("Drizzle",name,binding,n);
      for(const p of object(n.arguments[1])){
        const c=chain(p.value),base=c&&imported(c.base.callee);
        if(!c||!base||base.source!==im.source||!columnBuilders.has(base.name))continue;
        const field=literal(c.base.arguments[0])??(c.base.arguments[0]?.type==="StringLiteral"?undefined:p.name);if(!field)continue;
        const site={file:file.path,line:line(p.node)};
        const pk=c.calls.some(x=>x.name==="primaryKey"),notNull=c.calls.some(x=>x.name==="notNull");
        e.fields.push({name:p.name,storageName:field===p.name?undefined:field,type:base.name,line:site.line,nullable:notNull||pk?false:undefined});
        // Use property identity, not physical SQL column name, for references.
        if(pk)e.keys.push({kind:"PK",fields:[p.name],site});
        if(c.calls.some(x=>x.name==="unique"))e.keys.push({kind:"UNIQUE",fields:[p.name],site});
        for(const call of c.calls.filter(x=>x.name==="references")){
          const cb=call.node.arguments[0];if(cb?.type!=="ArrowFunctionExpression"||cb.params.length)continue;
          const body=unwrap(cb.body);const m=member(body);
          if(!m||body?.type!=="MemberExpression")continue;
          const ref=target(body.object);if(!ref)continue;
          e.references.push({kind:"foreign key",fields:[p.name],target:m.base,targetFields:[m.name],targetBinding:ref,site:{file:file.path,line:line(call.node)}});
        }
      }
      // Table-level callback: accept only direct imported PK/unique/FK calls
      // with an exact callback parameter and literal column arrays.
      const cb=n.arguments[2];
      if(cb?.type==="ArrowFunctionExpression"&&cb.params.length===1&&cb.params[0].type==="Identifier"){
        const param=cb.params[0].name, body=unwrap(cb.body);
        const items=body?.type==="ArrayExpression"?body.elements:object(body).map(p=>p.value);
        const cols=(v:t.Node|undefined,local:boolean)=>{
          if(v?.type!=="ArrayExpression")return [];
          const pairs=v.elements.map(x=>member(unwrap(x)));
          if(!pairs.length||pairs.some(x=>!x||local&&x.base!==param||!local&&x.base===param))return [];
          return pairs as {base:string;name:string}[];
        };
        for(const item of items){
          const x=unwrap(item);if(x?.type!=="CallExpression")continue;
          // The callback parameter can shadow an imported constraint builder.
          if(x.callee.type==="Identifier"&&x.callee.name===param||member(x.callee)?.base===param)continue;
          const b=imported(x.callee);if(b?.source!==im.source)continue;
          const opts=object(x.arguments[0]),get=(k:string)=>opts.find(o=>o.name===k)?.value;
          const site={file:file.path,line:line(x)};
          if(b.name==="primaryKey"||b.name==="unique"){
            const fields=cols(get("columns"),true).map(x=>x.name);
            if(fields.length)e.keys.push({kind:b.name==="primaryKey"?"PK":"UNIQUE",fields,site});
          }else if(b.name==="foreignKey"){
            const fields=cols(get("columns"),true).map(x=>x.name),foreign=cols(get("foreignColumns"),false);
            if(!fields.length||foreign.length!==fields.length||!foreign.every(x=>x.base===foreign[0].base))continue;
            const base=foreign[0].base, ref=written.has(base)?undefined:imports.has(base)?{source:imports.get(base)!.source,name:imports.get(base)!.name}:decls.has(base)?{name:base}:undefined;
            if(ref)e.references.push({kind:"foreign key",fields,target:base,targetFields:foreign.map(x=>x.name),targetBinding:ref,site});
          }
        }
      }
      result.entities.push(e);
    } else if(im.source==="mongoose"&&im.name==="model"){
      const e=entity("Mongoose",name,binding,n);
      const schema=n.arguments[1]?.type==="Identifier"&&!written.has(n.arguments[1].name)?unwrap(decls.get(n.arguments[1].name)):unwrap(n.arguments[1]);
      if(schema?.type==="NewExpression"||schema?.type==="CallExpression"){
        const s=imported(schema.callee);
        if(s?.source==="mongoose"&&s.name==="Schema")for(const p of object(schema.arguments[0])){
          const opts=object(p.value),get=(k:string)=>opts.find(o=>o.name===k)?.value;
          const array=p.value.type==="ArrayExpression",rawType=get("type")??p.value;
          const type=rawType.type==="Identifier"?rawType.name:rawType.type==="MemberExpression"?prop(rawType.property):rawType.type==="ArrayExpression"?"Array":undefined;
          const site={file:file.path,line:line(p.node)};
          e.fields.push({name:p.name,type:erName(type),nullable:undefined,line:site.line});
          if(bool(get("unique"))===true)e.keys.push({kind:"UNIQUE",fields:[p.name],site});
          const inner=array?object(p.value.type==="ArrayExpression"?p.value.elements[0]:undefined):[];
          const ref=literal(get("ref")??inner.find(o=>o.name==="ref")?.value);
          if(ref)e.references.push({kind:"document reference",fields:[p.name],target:ref,targetFields:[],site,many:array||rawType.type==="ArrayExpression"});
        }
      }
      result.entities.push(e);
    }
  }
  return result;
}
