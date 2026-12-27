import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { SourceAnalyzer } from "../src/analyzer/sourceAnalyzer";
import { analyzeLanguageFlows } from "../src/analyzer/languageFlows";
import { LANGUAGE_TO_EXTENSIONS } from "../src/scanner/scannerPolicy";
import { buildFlowReport } from "../src/services/d2Flows";
import { languageFiles, routines, structures } from "./languageFixtures";

test("every scanner language has a real offline flow or structure fixture", async () => {
  const existing = ["typescript","typescriptreact","javascript","javascriptreact"];
  assert.deepEqual([...existing,...Object.keys(routines),...Object.keys(structures)].sort(),
    Object.keys(LANGUAGE_TO_EXTENSIONS).sort());
  const project = new SourceAnalyzer().analyzeProject(languageFiles);
  const before = JSON.stringify(project);
  const report = await buildFlowReport(project, () => false, languageFiles);
  assert.equal(report.partial,false);
  assert.equal(JSON.stringify(project),before);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_VALUE/);
  for (const {path,language} of languageFiles) {
    const charts = report.charts.filter(c=>c.nodes[0].path === path);
    if (language in structures) {
      assert.ok(charts.some(c=>c.group === "Structure" && c.edges.length), language);
      assert.ok(!charts.some(c=>c.group === "Execution"), language);
      continue;
    }
    const chart = charts.find(c=>c.group === "Execution" && c.title.includes("submit"));
    assert.ok(chart, language);
    const yes = chart.edges.find(e=>e.label === "Yes");
    const no = chart.edges.find(e=>e.label === "No");
    assert.ok(yes && no && yes.to !== no.to, language);
    assert.equal(chart.nodes[yes.to].kind,"end",language);
    assert.ok(!chart.edges.some(e=>e.from === yes.to), language);
    assert.equal(report.layouts[chart.layout].routes.length,chart.edges.length);
    if (language === "html") assert.equal(chart.nodes[0].line,3);
  }
});

test("loop exits, switch fallthrough, Rust match, XSLT and literal isolation", async () => {
  const files = [
    { path:"a.py", language:"python", content:'def run():\n while pending():\n  save("PRIVATE_VALUE")\n return True' },
    { path:"a.c", language:"c", content:"int f(int x){ switch(x){case 1: save(); case 2: send(); break; default: return 0;} return 1; }" },
    { path:"a.rs", language:"rust", content:"fn pick(x:i32) -> i32 { match x { 0 => 1, _ => 2 } }" },
    { path:"a.xml", language:"xml", content:'<xsl:template match="/"><xsl:if test="ok"><xsl:value-of select="id"/></xsl:if></xsl:template>' },
    { path:"style.css", language:"css", content:"@function --double(--x) { result: calc(var(--x) * 2); }" },
    { path:"cond.py", language:"python", content:"def run(ok):\n return save() if ok else cancel()" },
    { path:"a.sql", language:"sql", content:"-- CREATE FUNCTION fake()\nCREATE PROCEDURE run() BEGIN IF a THEN CALL process('PRIVATE_VALUE'); ELSE CALL cancel(); END IF; END;" },
  ];
  const original = new SourceAnalyzer().analyzeProject(files);
  const {project,partial} = await analyzeLanguageFlows(original, files, () => false);
  assert.ok(!partial);
  const [py,c,rust,xml,css,cond,sql] = project.files.map(f => f.flows![0]);
  assert.ok(py.edges.some(e => py.nodes[e.from].label.startsWith("save") && py.nodes[e.to].kind === "decision"));
  assert.ok(c.edges.some(e => c.nodes[e.from].label.startsWith("save") && c.nodes[e.to].label.startsWith("send")));
  assert.ok(rust.edges.some(e=>e.label === "Default"));
  assert.ok(xml.edges.some(e=>e.label === "Yes"));
  assert.equal(css.nodes[0].label, "--double");
  assert.equal(css.nodes[1].kind, "end");
  assert.equal(cond.nodes[1].label, "ok");
  assert.equal(cond.nodes[2].label, "save()");
  assert.ok(sql.title.startsWith("run") && sql.edges.some(e=>e.label === "No"));
  assert.doesNotMatch(JSON.stringify([py,c,rust,xml,sql]),/PRIVATE_VALUE/);
});

test("packaged Tree-sitter runtime includes the exact adjacent upstream source maps", () => {
  execFileSync(process.execPath, ["tools/package-d2.mjs"]);
  for (const runtime of ["web-tree-sitter.cjs", "web-tree-sitter.wasm"]) {
    const artifact = readFileSync("dist/parsers/" + runtime);
    const mapName = runtime + ".map";
    assert.ok(artifact.includes(Buffer.from(mapName)), runtime + " map reference");
    const map = readFileSync("dist/parsers/" + mapName);
    assert.deepEqual(map, readFileSync("node_modules/web-tree-sitter/" + mapName));
    assert.equal(JSON.parse(map.toString("utf8")).version, 3);
  }
});
