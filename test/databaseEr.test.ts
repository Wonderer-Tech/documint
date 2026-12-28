import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildDatabaseEr,databaseErCharts } from "../src/services/databaseEr";
import { buildFlowReport } from "../src/services/d2Flows";
import { IncrementalDocumentation } from "../src/services/incrementalDocumentation";
import { databaseErFragments,databaseErScript } from "../src/services/htmlDatabaseEr";
import { buildLocalDocumentationDocument } from "../src/services/localDocumentationDocument";
import type { WorkspaceFile } from "../src/types";
const file=(path:string,content:string,language="sql"):WorkspaceFile=>({path,content,language});
const sql=[
file("parent.sql",`-- CREATE TABLE fake(id int);
CREATE TABLE public.accounts (tenant INT NOT NULL, id INT NOT NULL, note TEXT DEFAULT 'secret', PRIMARY KEY(tenant,id));
CREATE TABLE public.self (id INT PRIMARY KEY, parent INT REFERENCES public.self(id));
CREATE TABLE public.audit (id INT PRIMARY KEY, account INT, tenant INT, UNIQUE(tenant,account));`),
file("migration.sql",`ALTER TABLE public.audit ADD CONSTRAINT account_fk FOREIGN KEY (tenant,account) REFERENCES public.accounts(tenant,id);
CREATE TABLE public.events (tenant INT, account INT, FOREIGN KEY(tenant,account) REFERENCES public.accounts);
ALTER TABLE public.audit DROP COLUMN obsolete;
CREATE TABLE public.orphan (id INT REFERENCES missing(id));
CREATE TABLE public.bad (id INT REFERENCES public.accounts(bogus));`)];
test("SQL DDL extracts composite keys, cross-file ALTER foreign keys, self links and unresolved evidence",async()=>{
  const model=await buildDatabaseEr(sql);
  assert.equal(model.entities.length,6);
  const accounts=model.entities.find(e=>e.name==="public.accounts")!;
  assert.deepEqual(accounts.keys[0].fields,["tenant","id"]);
  const audit=model.entities.find(e=>e.name==="public.audit")!;
  const relation=model.relationships.find(r=>r.from===audit.id)!;
  assert.equal(relation.to,accounts.id);assert.equal(relation.status,"resolved");
  assert.deepEqual(relation.targetFields,["tenant","id"]);
  assert.match(relation.cardinality,/at most one/);
  assert.equal(relation.site.file,"migration.sql");
  const events=model.entities.find(e=>e.name==="public.events")!;
  assert.deepEqual(model.relationships.find(r=>r.from===events.id)?.targetFields,["tenant","id"]);
  assert.equal(model.relationships.filter(r=>r.status==="resolved").length,3);
  assert.equal(model.relationships.filter(r=>r.status==="missing entity").length,1);
  assert.equal(model.relationships.filter(r=>r.status==="unknown columns").length,1);
  assert.equal(model.limitations.length,1);
  assert.doesNotMatch(JSON.stringify(model),/secret|fake/);
});
test("SQL ignores quoted strings, respects qualified identity and marks duplicate declaration ambiguity",async()=>{
  const model=await buildDatabaseEr([file("s.sql",`CREATE TABLE "One"."Account" ("id" INT PRIMARY KEY);
CREATE TABLE "Two"."Account" ("id" INT PRIMARY KEY);
CREATE TABLE "One".log (id INT REFERENCES "Account"("id"));
CREATE TABLE duplicate(id INT PRIMARY KEY);
CREATE TABLE duplicate(id INT PRIMARY KEY);
CREATE TABLE ambiguous(id INT REFERENCES duplicate(id));
SELECT $$ CREATE TABLE pretend (id int); $$;
CREATE TABLE emails (id INT, CHECK(id > 0), note TEXT DEFAULT 'CREATE TABLE hidden()');`)]);
  const log=model.entities.find(e=>e.name==="One.log")!;
  assert.equal(model.relationships.find(r=>r.from===log.id)?.to,model.entities.find(e=>e.name==="One.Account")?.id);
  assert.equal(model.relationships.find(r=>r.target==="duplicate")?.status,"ambiguous");
  assert.doesNotMatch(JSON.stringify(model),/pretend|hidden/);
});
const prisma=[file("db/schema.prisma",`model User {
  tenant Int
  id Int
  posts Post[]
  @@id([tenant, id])
}
model Post {
  id Int @id
  tenant Int
  userId Int
  user User @relation(fields: [tenant, userId], references: [tenant, id])
  description String?
  @@unique([tenant, userId])
}
enum Status {
  ACTIVE
}`,"prisma")];
test("Prisma composite FK and inverse list relation remain distinct, scalars and enum never become models",async()=>{
  const model=await buildDatabaseEr(prisma);
  assert.equal(model.entities.length,2);
  assert.equal(model.relationships.length,2);
  const fk=model.relationships.find(r=>r.kind==="foreign key")!;
  assert.equal(fk.status,"resolved");assert.deepEqual(fk.fields,["tenant","userId"]);assert.match(fk.cardinality,/at most one/);
  assert.equal(model.relationships.find(r=>r.kind==="relation")?.cardinality,"declared list reference");
  assert.equal(model.entities.find(e=>e.name==="Post")?.fields.find(f=>f.name==="description")?.nullable,true);
});
const orm=[file("users.ts",`import {pgTable, integer} from "drizzle-orm/pg-core";
export const users = pgTable("users", { id: integer("user_id").primaryKey() });`,"typescript"),
file("posts.ts",`import {pgTable as table, integer, text, foreignKey, primaryKey} from "drizzle-orm/pg-core";
import {users as u} from "./users.js";
export const posts=table("posts",{id:integer().primaryKey(), userId:integer("user_id").notNull().references(()=>u.id),title:text()});
export const composite=table("composite",{a:integer(),b:integer()},t=>[primaryKey({columns:[t.a,t.b]}),foreignKey({columns:[t.a],foreignColumns:[u.id]})]);
const fake = something("fake",{ id: integer() });`,"typescript"),
file("mongo.ts",`import mongoose,{Schema,model} from "mongoose";
const schema=new Schema({name:String, email:{type:String,unique:true},friends:[{type:Schema.Types.ObjectId,ref:"Person"}]});
export const Person=model("Person",schema);
const other=new Schema({owner:{type:Schema.Types.ObjectId,ref:"Person"}});
export const Note=mongoose.model("Note",other);`,"typescript")];
test("Drizzle exact ESM bindings, column mapping and table constraints; Mongoose explicit refs not guessed from names",async()=>{
  const model=await buildDatabaseEr(orm);
  assert.equal(model.entities.length,5);
  const users=model.entities.find(e=>e.name==="users")!;
  assert.equal(users.fields[0].storageName,"user_id");
  const posts=model.entities.find(e=>e.name==="posts")!;
  assert.equal(model.relationships.find(r=>r.from===posts.id)?.to,users.id);
  const composite=model.entities.find(e=>e.name==="composite")!;
  assert.deepEqual(composite.keys[0].fields,["a","b"]);
  assert.equal(model.relationships.find(r=>r.from===composite.id)?.status,"resolved");
  const person=model.entities.find(e=>e.name==="Person")!;
  assert.equal(model.relationships.find(r=>r.from===person.id)?.cardinality,"declared list reference");
  assert.equal(model.relationships.filter(r=>r.status==="resolved").length,4);
  assert.doesNotMatch(JSON.stringify(model),/fake/);
});
test("mutable ORM factories, shadowed callback builders and malformed explicit target field lists are not guessed",async()=>{
  const model=await buildDatabaseEr([
    file("schema.ts",`import {pgTable, integer, primaryKey} from "drizzle-orm/pg-core";
      const sample=pgTable("sample",{id:integer()},primaryKey=>[primaryKey({columns:[primaryKey.id]})]);`,"typescript"),
    file("change.ts",`import {pgTable, integer} from "drizzle-orm/pg-core";
      const fake=pgTable("fake",{id:integer()}); pgTable=another;`,"typescript"),
    file("s.sql",`CREATE TABLE a(id INT PRIMARY KEY); CREATE TABLE b(id INT REFERENCES a(unsupported(id)));`),
  ]);
  assert.equal(model.entities.find(e=>e.name==="sample")?.keys.length,0);
  assert.ok(!model.entities.some(e=>e.name==="fake"));
  assert.equal(model.relationships.find(r=>r.target==="a")?.status,"unknown columns");
});
test("changed and deleted database sources relink cached declarations; bounded charts retain all resolved edges",async()=>{
  const cache=new IncrementalDocumentation(),files=[...sql,...prisma,...orm];
  cache.analyze(new SourceAnalyzer(),files,true);const first=await buildDatabaseEr(files,()=>false,cache);
  const warm=IncrementalDocumentation.deserialize(cache.serialize());
  const newFiles=files.filter(f=>f.path!=="users.ts");
  warm.analyze(new SourceAnalyzer(),newFiles,true);const next=await buildDatabaseEr(newFiles,()=>false,warm);
  assert.equal(warm.stats.reused,newFiles.length);
  assert.equal(next.relationships.filter(r=>r.targetBinding?.source&&r.status==="missing entity").length,2);
  assert.equal([...databaseErCharts(first)].reduce((sum,c)=>sum+c.edges.length,0),first.relationships.filter(r=>r.status==="resolved").length);
});
test("D2 ER geometry and offline HTML generated; visual selection, filters and flow navigation execute",async()=>{
  const cache=new IncrementalDocumentation(),project=cache.analyze(new SourceAnalyzer(),sql,true);
  const report=await buildFlowReport(project,()=>false,sql,cache);
  assert.equal(report.partial,false);
  const er=report.charts.filter(c=>c.group==="Database ER");assert.ok(er.length>0);
  for(const c of er)assert.equal(report.layouts[c.layout].routes.length,c.edges.length);
  const html=buildLocalDocumentationDocument("ER",sql,project,{flows:report}).html;
  assert.match(html,/id="dm-er"/);assert.match(html,/id="er-data"/);assert.doesNotMatch(html,/<script[^>]+src="https?:/);
  const fragments=databaseErFragments(report,"nonce");const json=/id="er-data">(.+?)<\/script>/.exec(fragments.script)![1];
  class Element{
    children:Element[]=[];textContent="";value="";disabled=false;attrs=new Map<string,string>();onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;
    appendChild(e:Element){this.children.push(e);return e;}replaceChildren(){this.children=[];}setAttribute(k:string,v:string){this.attrs.set(k,v);}
    getPointAtLength(){return {x:10,y:10};}getTotalLength(){return 20;}
  }
  const controls=new Map<string,Element>(),get=(k:string)=>{if(!controls.has(k))controls.set(k,new Element());return controls.get(k)!;};
  const root={querySelector:(s:string)=>get(s.match(/data-er="([^"]+)"/)![1])},events:any[]=[];
  const document={getElementById:(id:string)=>id==="dm-er"?root:{textContent:json},createElement:()=>new Element(),createElementNS:()=>new Element(),dispatchEvent:(e:any)=>events.push(e)};
  class CustomEvent{constructor(public type:string,public options:any){}}
  runInNewContext(databaseErScript,{document,CustomEvent});
  assert.equal(get("list").children.length,6);assert.ok(get("scene").children.length>0);
  get("search").value="tenant audit";get("search").oninput!();assert.equal(get("list").children.length,1);
  get("flow").onclick!();assert.equal(report.charts[events[0].options.detail.index].group,"Database ER");
});

test("MongoDB native driver reports typed collections, inferred ObjectId and declared lookup relationships, and CRUD", async () => {
  const files = [
    file("db.ts", `import type { Collection } from "mongodb";
import type { Article, Author } from "./schema";
export function articles(): Collection<Article> { return db.collection<Article>("articles"); }
export function authors(): Collection<Author> { return db.collection<Author>("authors"); }
export function fake() { return unrelated.collection("fake"); }`, "typescript"),
    file("schema.ts", `import type {ObjectId} from "mongodb";
export interface Article { _id: ObjectId; authorId: ObjectId; relatedAuthorId: ObjectId; }
export type Author = { _id: ObjectId; name: string; };`, "typescript"),
    file("write.ts", `import { articles } from "./db";
export function write() {
  const current = articles();
  current.insertOne(document);
  return current.aggregate([{ $lookup: { from: "authors", localField: "relatedAuthorId", foreignField: "_id", as: "joined" } }]);
}`, "typescript"),
  ];
  const model = await buildDatabaseEr(files);
  assert.deepEqual(model.entities.map(e => e.name), ["articles", "authors"]);
  assert.deepEqual(model.entities[0].fields.map(f => [f.name, f.type]), [
    ["_id", "ObjectId"], ["authorId", "ObjectId"], ["relatedAuthorId", "ObjectId"],
  ]);
  assert.equal(model.entities[0].fields[0].file, "schema.ts");
  assert.deepEqual(model.relationships.map(r => [r.kind, r.status]), [
    ["lookup", "resolved"], ["inferred document reference", "resolved"],
  ]);
  assert.deepEqual(model.mongoOperations?.map(op => op.method), ["insertOne", "aggregate"]);
});

test("Mongo CRUD respects block, catch and loop bindings that shadow a collection", async () => {
  const model = await buildDatabaseEr([
    file("db.ts", 'import type { Collection } from "mongodb"; export function items(): Collection<Item> { return db.collection<Item>("items"); }', "typescript"),
    file("service.ts", `import {items} from "./db";
      function save(fake: any) {
        const records = items();
        { const {records} = fake; records.insertOne({}); }
        try {} catch (records) { records.deleteOne({}); }
        for (const records of fake) { records.updateOne({}); }
        records.find();
      }`, "typescript"),
  ]);
  assert.deepEqual(model.mongoOperations?.map(op => [op.collection, op.method]), [["items", "find"]]);
});
