import test from "node:test";
import assert from "node:assert/strict";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { buildImpactIndex, resolveChangeImpact } from "../src/services/changeImpact";
import { buildFlowReport } from "../src/services/d2Flows";

const analyze = (sources: Record<string,string>) => new SourceAnalyzer().analyzeProject(
  Object.entries(sources).map(([path,content]) => ({ path, content, language: "typescript" })));
const sources = {
  "src/core.ts": "export function work() { return 1; } export function unrelated() {}",
  "src/mid.ts": 'import { work } from "./core.js"; export function run() { return work(); }',
  "src/api.ts": 'import express from "express"; import { run } from "./mid"; const app=express(); app.post("/secret-route",run);',
  "src/other.ts": 'import { unrelated } from "./core"; export function work() { unrelated(); }',
  "src/consumer.ts": 'import "./other";',
};
test("function impact follows exact callers and entry registrations, not unrelated imports or same names", () => {
  const index = buildImpactIndex(analyze(sources));
  const root = index.functions.find(f => f.path === "src/core.ts" && f.label === "work")!;
  const result = resolveChangeImpact(index,"function",root.id)!;
  assert.deepEqual(result.callers.map(f => [f.label,f.distance]), [["run",1]]);
  assert.deepEqual(result.files.map(f => [f.path,f.distance]), [["src/mid.ts",1],["src/api.ts",2]]);
  assert.ok(result.journeys.some(e => e.label === "Express POST"));
  assert.ok(!result.journeys.some(e => e.path === "src/other.ts"));
  assert.equal(result.chart.edges[0].dataSite?.path,"src/mid.ts");
  assert.equal(result.chart.edges[0].dataSite?.line,1);
  assert.ok(!JSON.stringify(index).includes("/secret-route"));
  assert.equal(resolveChangeImpact(index,"function","missing"),undefined);
});
test("file impact reaches transitive dependents including imports and inferred emitted extension calls", () => {
  const index = buildImpactIndex(analyze(sources));
  const result = resolveChangeImpact(index,"file","src/core.ts")!;
  assert.deepEqual(new Map(result.files.map(f => [f.path,f.distance])),new Map([
    ["src/mid.ts",1],["src/other.ts",1],["src/api.ts",2],["src/consumer.ts",2],
  ]));
  assert.ok(result.journeys.some(e => e.label === "Express POST"));
  assert.equal(result.chart.nodes.length,5);
  assert.equal(result.chart.edges.length,4);
  assert.equal(result.layout.positions.length,5);
});
test("cycle-safe shortest paths, complete lists despite the 24-node visual cap", () => {
  const paths = Array.from({length:31},(_,i) => "f"+i+".ts");
  const files = paths.map(path => ({id:path,path,label:path,line:1}));
  const index = { files, functions: [], entries: [], callLinks: [], fileLinks: [
    ...paths.slice(1).map((to,i) => ({from:paths[i],to,label:"import"})),
    {from:paths[30],to:paths[0],label:"import"},
    {from:paths[0],to:paths[2],label:"import"},
  ] };
  const result = resolveChangeImpact(index,"file",paths[0])!;
  assert.equal(result.files.length,30);
  assert.equal(result.files.find(f => f.id === paths[2])?.distance,1);
  assert.equal(result.files.find(f => f.id === paths[30])?.distance,29);
  assert.equal(result.chart.nodes.length,24);
  assert.equal(result.chart.edges.length,23);
  assert.equal(result.hidden,7);
  assert.equal(resolveChangeImpact({...index,fileLinks:[]},"file",paths[0])!.files.length,0);
});
test("real FlowReport embeds one reusable source-derived impact index", async () => {
  const report = await buildFlowReport(analyze(sources));
  assert.ok(report.impact);
  assert.equal(report.impact.files.length,5);
  assert.ok(report.charts.some(c => c.group === "Feature journey" && c.journeyId));
  assert.ok(!report.charts.some(c => c.group === "Change impact"));
});

// Exercise the actual embedded offline JS without requiring a browser binary.
// SVG geometry is mocked; the test validates event wiring and rendered data.
test("offline impact controls execute the serialized engine and navigate complete result lists", async () => {
  const { runInNewContext } = await import("node:vm");
  const { flowScript } = await import("../src/services/htmlFlowScript");
  class Element {
    children: (Element|string)[] = [];
    private selection: string | undefined;
    get value(): string {
      if (this.selection !== undefined) return this.selection;
      for (const item of this.children) if (typeof item !== "string" && item.value) return item.value;
      return "";
    }
    set value(value: string) { this.selection = value; }
    textContent = "";
    hidden = false;
    disabled = false;
    clientWidth = 800; clientHeight = 400;
    onclick?: () => void;
    onchange?: () => void;
    oninput?: () => void;
    label = "";
    attributes = new Map<string,string>();
    classList = { add() {}, remove() {}, toggle() {} };
    style = { setProperty() {} };
    append(...items: (Element|string)[]) {
      this.children.push(...items);
    }
    appendChild(item: Element) { this.append(item); }
    replaceChildren() { this.children = []; this.value = ""; this.textContent = ""; }
    setAttribute(k: string,v: string) { this.attributes.set(k,v); }
    getBBox() { return { x:0,y:0,width:500,height:300 }; }
    getTotalLength() { return 1; }
    getPointAtLength() { return {x:0,y:0}; }
    getComputedTextLength() { return 0; }
  }
  const index = buildImpactIndex(analyze(sources));
  const controls = new Map<string,Element>();
  const get = (key: string) => {
    if (!controls.has(key)) controls.set(key,new Element());
    return controls.get(key)!;
  };
  const root = { querySelector(selector: string) {
    return selector === "input" ? get("search") : get(selector.match(/data-df="([^"]+)"/)![1]);
  }, querySelectorAll() { return []; } };
  const charts=Array.from({length:205},(_,i)=>({group:"Feature journey",title:"Journey "+i,
    layout:0,nodes:[{label:"Journey "+i,path:"src/core.ts",line:1,kind:"start"}],edges:[]}));
  const { flowFragments } = await import("../src/services/htmlFlows");
  const { script } = flowFragments({ charts, layouts: [{ positions:[{x:0,y:0}],routes:[] }], impact:index, partial:false }, "");
  const payloads = new Map([...script.matchAll(/id="([^"]+)">([\s\S]*?)<\/script>/g)]
    .map(match => [match[1], {textContent:match[2]}]));
  const loaded: string[] = [];
  const document = { getElementById(id: string) {
    if (id === "dm-flows") return root;
    loaded.push(id);
    return payloads.get(id);
  },
    querySelectorAll() { return []; }, createElement() { return new Element(); },
    createElementNS() { return new Element(); }, addEventListener() {} };
  class Option extends Element { constructor(text: string,value: string) { super(); this.textContent=text; this.value=value; } }
  runInNewContext(flowScript, { document, Option, ResizeObserver: class { observe() {} }, setTimeout, clearTimeout });
  assert.deepEqual(loaded, ["df-data", "df-chart-0", "df-strings", "df-layout-0"]);
  get("category").value = "Feature journey";
  get("category").onchange!();
  get("search").value = "Feature journey";
  get("search").oninput!();
  assert.match(get("page").textContent,/1 \/ 3/);
  get("page-next").onclick!();
  get("page-next").onclick!();
  assert.equal(get("detail").textContent,"Journey 200");
  assert.equal(get("page-next").disabled,true);
  get("page-prev").onclick!();
  assert.equal(get("detail").textContent,"Journey 100");
  get("category").value="";
  get("search").value = "Change impact Function · work · src/core.ts";
  get("search").oninput!();
  // The mock select has no native optgroup selection semantics; select its exact option.
  const group = get("picker").children[0] as Element;
  get("picker").value = (group.children[0] as Element).value;
  get("picker").onchange!();
  assert.equal(get("detail").textContent,"work");
  assert.match(get("impact-summary").textContent,/2 affected files \(1 direct, 1 transitive\)/);
  const propagation = (get("choices").children as Element[]).find(e => e.textContent === "Propagate: run")!;
  propagation.onclick!();
  assert.equal(get("detail").textContent,"run");
  get("impact-category").value = "journeys";
  get("impact-category").onchange!();
  assert.ok((get("impact-list").children as Element[]).some(row =>
    (row.children[0] as Element).textContent === "Express POST"));
  const reads = loaded.length;
  get("search").value = "no match at all";
  get("search").oninput!();
  assert.equal(loaded.length, reads, "inventory search does not fetch diagram detail");
  assert.equal(get("impact-panel").hidden,true);
});
