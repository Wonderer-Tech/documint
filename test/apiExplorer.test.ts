import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import type { WorkspaceFile } from "../src/types";
import { buildApiExplorer, expressOperations, extractApiContract } from "../src/services/apiExplorer";
import { buildFlowReport } from "../src/services/d2Flows";
import { apiExplorerFragments, apiExplorerScript } from "../src/services/htmlApiExplorer";
import { IncrementalDocumentation } from "../src/services/incrementalDocumentation";
import { buildLocalDocumentationDocument } from "../src/services/localDocumentationDocument";

const file=(path:string,content:string,language="typescript"):WorkspaceFile=>({path,content,language});
const source=[
  file("app.ts",'import express from "express"; import { api } from "./api.js"; const app=express(); app.use("/v1",api); app.get("/ping", (request,response)=>response.sendStatus(204));'),
  file("api.ts",'import { Router } from "express"; import accounts from "./accounts"; export const api=Router(); api.use("/accounts",accounts);'),
  file("accounts.ts",'import express from "express"; import { show } from "./handler"; const router=express.Router(); export default router; router.get("/:id", missingMiddleware, show); router.route("/new").post((r,s)=>s.status(201).json({ok:true}));'),
  file("handler.ts",`export function show(input:any,output:any) {
    const response=output;
    const id=input.params.id;
    const page=input.query.page;
    const email=input.body["email"];
    input.get("Authorization");
    function shadow(input:any,output:any) { input.body.fake; output.status(555).json({fake:true}); }
    return response.status(200).json({id, email, active:true, token:"secret-value"});
  }`),
];
const analyze=(files:WorkspaceFile[])=>new SourceAnalyzer().analyzeProject(files);
test("Express nested mounts and exact cross-file handlers retain request/response provenance",()=>{
  const ops=expressOperations(analyze(source));
  assert.equal(ops.length,3);
  const get=ops.find(o=>o.pattern==="/:id")!;
  assert.deepEqual(get.mountedPatterns,["/v1/accounts/:id"]);
  assert.equal(get.journeyId?.length!>0,true);
  assert.deepEqual(get.handlers.map(h=>h.name),[undefined,"show"]);
  assert.equal(get.handlers[1].file,"handler.ts");
  assert.deepEqual(get.handlers[1].request.map(r=>[r.location,r.name]),[["path","id"],["query","page"],["body","email"],["header","Authorization"]]);
  assert.deepEqual(get.handlers[1].responses.map(r=>[r.method,r.status,r.type]),[["json","200","object"]]);
  assert.deepEqual(get.handlers[1].responses[0].fields?.map(f=>f.name),["id","email","active","token"]);
  assert.doesNotMatch(JSON.stringify(ops),/secret-value|fake|555/);
  assert.deepEqual(ops.find(o=>o.method==="POST")?.mountedPatterns,["/v1/accounts/new"]);
  assert.equal(ops.find(o=>o.pattern==="/ping")?.handlers[0].responses[0].status,"204");
});
test("ambiguous/dynamic mounts, mutable or shadowed bindings and sensitive path suffixes are not guessed",()=>{
  const inputs=[
    file("routes.ts",`import express from "express"; const app=express();
      const router=express.Router(); app.use(prefix,router);
      router.get("/safe", (r,s)=>{ r=other; r.body.falseField; s.status(201).json({ok:true}); });
      router.get("/x?token=secret",dynamicHandler); app.get(dynamicPath,dynamicHandler);
      app.get("/" + secret, dynamicHandler);
      function fake(express:any) { const app=express(); app.get("/fake", handler); }
    `),
    file("mutated.ts",'import express from "express"; const app=express(); app.get=replacement; app.get("/fake",()=>{});'),
  ];
  const ops=expressOperations(analyze(inputs));
  assert.equal(ops.length,4);
  assert.deepEqual(ops.find(o=>o.pattern==="/safe")?.mountedPatterns,[]);
  assert.deepEqual(ops.find(o=>o.pattern==="/safe")?.handlers[0].request,[]);
  assert.equal(ops.filter(o=>!o.pattern).length,3);
  assert.doesNotMatch(JSON.stringify(ops),/token=secret|falseField|\/fake/);
});
test("OpenAPI JSON local refs, inherited and overridden parameters, responses and source match",async()=>{
  const contract=file("spec.json",JSON.stringify({
    openapi:"3.1.0", paths:{"/v1/accounts/{id}":{parameters:[{in:"path",name:"id",required:true,schema:{type:"string"}}],
      get:{parameters:[{in:"query",name:"page",schema:{type:"integer"}}],responses:{
        "200":{content:{"application/json":{schema:{$ref:"#/components/schemas/Account"}}}},
        "404":{description:"private-description"}, "500":{$ref:"https://example.com/secret-schema"}
      }},post:{requestBody:{required:true,content:{"application/json":{schema:{$ref:"#/components/schemas/Account"}}}},responses:{201:{}}}}},
    components:{schemas:{Account:{type:"object",required:["id"],properties:{id:{type:"string",example:"secret-example"},active:{type:"boolean"}}}}}
  },null,2),"json");
  const model=await buildApiExplorer(analyze([...source,contract]),[...source,contract]);
  assert.equal(model.operations.length,5);
  const get=model.operations.find(o=>o.origin==="OpenAPI"&&o.method==="GET")!;
  assert.equal(get.matches.length,1);
  assert.equal(get.line,contract.content.split("\n").findIndex(line=>line.includes('"get":'))+1);
  assert.equal(get.request[0].required,true);
  assert.deepEqual(get.responses[0].fields,[{name:"id",type:"string",required:true},{name:"active",type:"boolean",required:false}]);
  assert.deepEqual(get.responses.map(r=>r.status),["200","404","500"]);
  assert.doesNotMatch(JSON.stringify(model),/secret-example|private-description|secret-schema/);
  assert.equal(get.handlers.length,0,"contract must not invent an implementation");
});
test("OpenAPI YAML parsed by packaged grammar with operation line and inline schema; Swagger v2 also supported",async()=>{
  const yaml=file("spec.yaml",`openapi: 3.0.0
paths:
  /users/{id}:
    get:
      parameters:
        - name: id
          in: path
          required: true
          schema: {type: string}
      responses:
        '200':
          content:
            application/json:
              schema:
                type: object
                required: [id]
                properties:
                  id: {type: string}
`,"yaml");
  const [operation]=await extractApiContract(yaml);
  assert.equal(operation.line,4);
  assert.equal(operation.pattern,"/users/{id}");
  assert.equal(operation.request[0].type,"string");
  assert.equal(operation.responses[0].fields?.[0].required,true);
  const [swagger]=await extractApiContract(file("swagger.yml",`swagger: 2.0
paths:
  /old:
    post:
      parameters:
        - in: body
          name: data
          schema: {type: object}
      responses:
        201: {description: success}
`,"yaml"));
  assert.equal(swagger.origin,"Swagger");
  assert.equal(swagger.request[0].location,"body");
  assert.equal(swagger.responses[0].status,"201");
});
test("persisted contracts and source facts refresh only edited files; generated HTML includes exact flow navigation and escaped data",async()=>{
  const spec=file("rest.json",'{"openapi":"3.0.0","paths":{"/ping":{"get":{"responses":{"204":{}}}}}}',"json");
  const files=[...source,spec];
  const cache=new IncrementalDocumentation();
  const project=cache.analyze(new SourceAnalyzer(),files,true);
  const report=await buildFlowReport(project,()=>false,files,cache);
  assert.equal(report.partial,false);
  assert.equal(report.api?.operations.length,4);
  const app=report.api!.operations.find(o=>o.origin==="Express"&&o.pattern==="/ping")!;
  assert.ok(report.charts.some(c=>c.journeyId===app.journeyId));
  const html=buildLocalDocumentationDocument("API",files,project,{flows:report}).html;
  assert.match(html,/id="dm-api"/);assert.match(html,/id="da-data"/);
  assert.match(html,/documint:api-flow/);
  assert.doesNotMatch(html,/secret-value/);
  const warm=IncrementalDocumentation.deserialize(cache.serialize());
  const changed=[...source,{...spec,content:spec.content.replace("/ping","/new")}];
  const refreshed=warm.analyze(new SourceAnalyzer(),changed,true);
  const next=await buildApiExplorer(refreshed,changed,()=>false,warm);
  assert.equal(warm.stats.parsed,1);
  assert.equal(warm.stats.reused,4);
  assert.ok(next.operations.some(o=>o.origin==="OpenAPI"&&o.pattern==="/new"));
  assert.ok(!next.operations.some(o=>o.origin==="OpenAPI"&&o.pattern==="/ping"));
  const malicious={...report,api:{operations:[{...app,pattern:"</script><script>alert(1)</script>"}],unavailableContracts:0}};
  assert.doesNotMatch(apiExplorerFragments(malicious,"test").script,/<script>alert/);
});
test("offline API controls filter, paginate, show details and open exact flow chart",()=>{
  const base=expressOperations(analyze(source)).find(o=>o.pattern==="/:id")!;
  const ops=[base,...Array.from({length:30},(_,i)=>({...base,id:"test"+i,pattern:"/test"+i,mountedPatterns:[],method:"POST"}))];
  class Element {
    children:Element[]=[];textContent="";value="";className="";dataset:Record<string,string>={};
    attrs=new Map<string,string>();disabled=false;onclick?:()=>void;oninput?:()=>void;onchange?:()=>void;
    appendChild(e:Element){this.children.push(e);return e;}
    replaceChildren(){this.children=[];}
    setAttribute(k:string,v:string){this.attrs.set(k,v);}
    scrollIntoView(){}
  }
  const controls=new Map<string,Element>();
  const get=(id:string)=>{if(!controls.has(id))controls.set(id,new Element());return controls.get(id)!};
  const root={querySelector:(s:string)=>get(s.match(/data-da="([^"]+)"/)![1])};
  const events:any[]=[];
  const document={getElementById:(id:string)=>id==="dm-api"?root:{textContent:JSON.stringify({operations:ops,charts:[{index:7,journeyId:base.journeyId,group:"Feature journey"}]})},
    createElement:()=>new Element(),dispatchEvent:(event:any)=>events.push(event)};
  class CustomEvent{constructor(public type:string,public options:any){}}
  runInNewContext(apiExplorerScript,{document,CustomEvent});
  assert.equal(get("list").children.length,24);
  get("next").onclick!();assert.equal(get("list").children.length,7);
  get("search").value="accounts id";get("search").oninput!();
  assert.equal(get("count").textContent,"1 of 31 endpoints");
  const descendants=(e:Element):Element[]=>[e,...e.children.flatMap(descendants)];
  const flow=descendants(get("detail")).find(e=>e.textContent==="Feature journey")!;
  flow.onclick!();assert.equal(events[0].options.detail.index,7);
  get("method").value="POST";get("method").onchange!();
  assert.equal(get("list").children.length,0);
});
