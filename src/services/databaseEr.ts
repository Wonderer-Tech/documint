import { analyzeMongo, type MongoOperation } from "../analyzer/mongoEvidence";
import { posix } from "node:path";
import type { WorkspaceFile } from "../types";
import { type ErEntity, type ErReference, type ErFacts, type ErSite } from "../analyzer/erEvidence";
import { extractErDeclarations } from "../analyzer/erDeclarations";
import { extractErOrm } from "../analyzer/erOrm";
import { relativeModulePath } from "../analyzer/jsModuleResolution";
import type { IncrementalDocumentation } from "./incrementalDocumentation";
import type { Flow } from "../analyzer/sourceFlows";

export interface ErRelationship extends ErReference {
  from:string; to?:string; status:"resolved"|"ambiguous"|"missing entity"|"unknown columns";
  cardinality:string;
}
export interface DatabaseEr {
  mongoOperations?:MongoOperation[];
  entities:ErEntity[]; relationships:ErRelationship[]; limitations:ErSite[];
  unavailableFiles:string[]; unresolvedAlters:number;
}
const sameSet=(a:string[],b:string[])=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));
const hasFields=(entity:ErEntity,fields:string[])=>fields.length>0&&new Set(fields).size===fields.length&&fields.every(f=>entity.fields.filter(x=>x.name===f).length===1);
const scalar=new Set(["String","Boolean","Int","BigInt","Float","Decimal","DateTime","Json","Bytes","Unsupported"]);
function resolveNamed(entities:ErEntity[],source:ErEntity,target:string):ErEntity[]{
  let peers=entities.filter(e=>e.format===source.format);
  if(source.format==="Prisma")peers=peers.filter(e=>posix.dirname(e.site.file)===posix.dirname(source.site.file));
  if(source.format==="SQL"&&!target.includes(".")&&source.name.includes(".")){
    const qualified=source.name.slice(0,source.name.lastIndexOf(".")+1)+target;
    const scoped=peers.filter(e=>e.name===qualified);if(scoped.length)return scoped;
  }
  return peers.filter(e=>e.name===target);
}
export function resolveDatabaseEr(facts:ErFacts[],workspacePaths:ReadonlySet<string>):DatabaseEr {
  const entities=facts.flatMap(f=>f.entities).map(e=>({...e,keys:[...e.keys],references:[...e.references]}));
  // Repeated declarations are distinct evidence, even on the same line.
  const counts=new Map<string,number>();for(const e of entities){const n=counts.get(e.id)??0;counts.set(e.id,n+1);if(n)e.id+=":"+n;}
  const limitations=facts.flatMap(f=>f.limitations), unavailableFiles:string[]=[];
  let unresolvedAlters=0;
  for(const alter of facts.flatMap(f=>f.alters)){
    const matches=entities.filter(e=>e.format==="SQL"&&e.name===alter.table);
    if(matches.length!==1){unresolvedAlters++;continue;}
    matches[0].keys.push(...alter.keys);matches[0].references.push(...alter.references);
  }
  for(const e of entities)e.keys=e.keys.filter(k=>hasFields(e,k.fields));
  const parsed=new Set(entities.map(e=>e.site.file));
  const relationships:ErRelationship[]=[];
  for(const from of entities){
    const retained:ErReference[]=[];
    for(const ref of from.references){
      let candidates:ErEntity[];
      if(ref.targetBinding){
        const b=ref.targetBinding;
        const file=b.source?relativeModulePath(from.site.file,b.source,workspacePaths,parsed):from.site.file;
        candidates=entities.filter(e=>e.format===from.format&&e.site.file===file&&(b.source?e.exports?.includes(b.name):e.binding===b.name));
      }else candidates=resolveNamed(entities,from,ref.target);
      if(ref.kind==="relation"&&(!candidates.length||scalar.has(ref.target)))continue; // scalar or enum / unsupported external type
      retained.push(ref);
      const to=candidates.length===1?candidates[0]:undefined;
      let targetFields=ref.targetFields;
      if(to&&ref.kind==="foreign key"&&ref.implicitTargetKey&&!targetFields.length){
        const pk=to.keys.filter(k=>k.kind==="PK");
        if(pk.length===1)targetFields=pk[0].fields;
      }
      const valid=!!to&&hasFields(from,ref.fields)&&(ref.kind!=="foreign key"||targetFields.length===ref.fields.length&&hasFields(to,targetFields));
      const status:ErRelationship["status"]=candidates.length>1?"ambiguous":!to?"missing entity":!valid?"unknown columns":"resolved";
      let cardinality="not established";
      if(valid&&ref.kind==="foreign key"){
        const unique=from.keys.some(k=>sameSet(k.fields,ref.fields));
        const fields=from.fields.filter(f=>ref.fields.includes(f.name));
        const required=fields.every(f=>f.nullable===false);
        const nullable=fields.some(f=>f.nullable===true);
        cardinality=(unique?"at most one referencing row by declared key":"no matching unique key observed")+
          (required?"; non-null source fields":nullable?"; nullable source field declared":"; source optionality not established");
      }else if(valid&&ref.kind==="lookup")cardinality="aggregation join; stored relationship and cardinality unverified";
      else if(valid&&ref.kind==="inferred document reference")cardinality="candidate from identifier type and field name; cardinality unverified";
      else if(valid&&ref.kind!=="foreign key")cardinality=ref.many?"declared list reference":"declared single reference";
      relationships.push({...ref,targetFields,from:from.id,to:to?.id,status,cardinality});
    }
    from.references=retained;
  }
  entities.sort((a,b)=>a.format.localeCompare(b.format)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {entities,relationships,limitations,unavailableFiles,unresolvedAlters};
}
export async function buildDatabaseEr(files:WorkspaceFile[],cancelled=()=>false,incremental?:IncrementalDocumentation):Promise<DatabaseEr>{
  const facts:ErFacts[]=[],unavailableFiles:string[]=[];
  for(const file of files){
    if(cancelled())break;
    if(!/\.(?:sql|prisma)$/i.test(file.path)&&!(/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file.path)&&/(?:drizzle-orm|mongoose)/.test(file.content)))continue;
    const parse=()=>/\.(?:sql|prisma)$/i.test(file.path)?extractErDeclarations(file):extractErOrm(file);
    try{facts.push(incremental?incremental.databaseFacts(file,parse):parse());}
    catch{unavailableFiles.push(file.path);}
  }
  const mongo = analyzeMongo(files, cancelled);
  facts.push({ entities: mongo.entities, alters: [], limitations: [] });
  const model=resolveDatabaseEr(facts,new Set(files.map(f=>f.path)));
  model.mongoOperations = mongo.operations;
  model.unavailableFiles=unavailableFiles;return model;
}
// Bound diagram layouts, not evidence. Each resolved relation appears on at
// least one edge page; disconnected entities also receive a diagram.
export function* databaseErCharts(model:DatabaseEr):Generator<Flow & {group:string}>{
  const entities=new Map(model.entities.map(e=>[e.id,e]));
  const relations=model.relationships.filter(r=>r.status==="resolved"&&r.to);
  const incident=new Set(relations.flatMap(r=>[r.from,r.to!]));
  for(let i=0;i<relations.length;i+=16){
    const page=relations.slice(i,i+16),ids=[...new Set(page.flatMap(r=>[r.from,r.to!]))];
    const indexes=new Map(ids.map((id,j)=>[id,j]));
    yield {group:"Database ER",title:"Relationships "+(i+1)+"–"+(i+page.length)+" of "+relations.length,structure:true,
      nodes:ids.map(id=>{const e=entities.get(id)!;return {label:e.name,path:e.site.file,line:e.site.line,kind:"action",entityId:id};}),
      edges:page.map(r=>({from:indexes.get(r.from)!,to:indexes.get(r.to!)!,label:r.kind==="inferred document reference"?"Inferred · "+r.fields.join(", ").slice(0,70):r.kind==="lookup"?"Lookup · "+r.fields.join(", ").slice(0,70):r.kind==="foreign key"?r.fields.join(", ").slice(0,80)+" → "+r.targetFields.join(", ").slice(0,80):r.fields.join(", ").slice(0,80),
        dataSite:{path:r.site.file,line:r.site.line,column:1}}))};
  }
  const isolated=model.entities.filter(e=>!incident.has(e.id));
  for(let i=0;i<isolated.length;i+=12)yield {group:"Database ER",title:"Other entities "+(i+1)+"–"+Math.min(i+12,isolated.length)+" of "+isolated.length,structure:true,
    nodes:isolated.slice(i,i+12).map(e=>({label:e.name,path:e.site.file,line:e.site.line,kind:"action",entityId:e.id})),edges:[]};
}
