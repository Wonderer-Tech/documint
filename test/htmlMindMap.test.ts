import test from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { renderMindMapFragments } from "../src/services/htmlMindMap";
import type { MindMapData } from "../src/services/mindMapModel";

function fixture(label = "Example"): MindMapData {
  return {
    version: 1,
    projectName: label,
    local: {
      root: {
        id: "local-0", label, kind: "project", provenance: "source", sources: [],
        children: [{
          id: "local-1", label: "page.ts", kind: "file", provenance: "source",
          sources: [{ path: "src/app/(internal)/[id]/page one.ts", symbol: "run", line: 2 }], children: [],
        }],
      },
      nodeCount: 2, mappedFileCount: 1, omittedFileCount: 0,
    },
    files: [{
      path: "src/app/(internal)/[id]/page one.ts", language: "typescript", lineCount: 8,
      entryPoint: true, symbols: [{ name: "run", kind: "function", line: 2, exported: true }],
      uses: [], usedBy: [],
    }],
  };
}

function embeddedPayload(markup: string): MindMapData & { sourceHrefs: [string, string][] } {
  const match = markup.match(/<script[^>]*id="dm-mindmap-data">([\s\S]*?)<\/script>/);
  assert.ok(match, "the data block is present");
  return JSON.parse(match[1]);
}

test("mind map emits no UI when the feature is absent or the source set is empty", () => {
  assert.deepEqual(renderMindMapFragments(), { styles: "", markup: "", script: "", tocHtml: "" });
  const data = fixture(); data.files = [];
  assert.deepEqual(renderMindMapFragments(data), { styles: "", markup: "", script: "", tocHtml: "" });
});

test("mind map serializes hostile model text as data without closing its script", () => {
  const text = '</script><img src=x onerror="alert(1)">&\u2028\u2029';
  const data = fixture(text);
  data.notice = text;
  data.local.root.description = text;
  data.files[0].description = { text, source: "file-comment" };
  const rendered = renderMindMapFragments(data, 'nonce"<unsafe');
  const parsed = embeddedPayload(rendered.markup);
  assert.equal(parsed.projectName, text);
  assert.equal(parsed.local.root.description, text);
  assert.equal(parsed.files[0].description?.text, text);
  assert.equal((rendered.markup.match(/<script\b/g) || []).length, 1);
  assert.equal((rendered.markup.match(/<\/script>/g) || []).length, 1);
  assert.ok(!rendered.markup.includes('<img src=x'));
  assert.ok(rendered.markup.includes('nonce="nonce&quot;&lt;unsafe"'));
  assert.ok(rendered.script.startsWith('<script nonce="nonce&quot;&lt;unsafe">'));
});

test("mind map provides encoded portable source links and does not mutate the model", () => {
  const data = fixture();
  const snapshot = JSON.stringify(data);
  const rendered = renderMindMapFragments(data);
  const links = new Map(embeddedPayload(rendered.markup).sourceHrefs);
  const expected = "../src/app/%28internal%29/%5Bid%5D/page%20one.ts";
  assert.equal(links.get(data.files[0].path), expected);
  assert.ok(rendered.markup.includes(`href="${expected}"`));
  assert.equal(JSON.stringify(data), snapshot);
});

test("AI concepts are available only with validated AI data and retain the source view", () => {
  const data = fixture();
  assert.ok(!renderMindMapFragments(data).markup.includes('data-mm-view="ai"'));
  data.ai = {
    ...data.local,
    root: { ...data.local.root, id: "ai-0", provenance: "ai", label: "Documentation pipeline" },
  };
  const rendered = renderMindMapFragments(data);
  assert.ok(rendered.markup.includes('data-mm-view="ai" aria-pressed="true"'));
  assert.ok(rendered.markup.includes('data-mm-view="local" aria-pressed="false"'));
  assert.equal(embeddedPayload(rendered.markup).ai?.root.label, "Documentation pipeline");
});

test("mind map runtime is valid standalone JavaScript and safely skips pages without a map", () => {
  const rendered = renderMindMapFragments(fixture());
  const runtime = rendered.script.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
  const script = new Script(runtime);
  assert.doesNotThrow(() => script.runInNewContext({ document: { getElementById: () => null } }));
});

test("mind map data errors are isolated and leave a useful source fallback", () => {
  const rendered = renderMindMapFragments(fixture());
  const runtime = rendered.script.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
  const status = { textContent: "" };
  assert.doesNotThrow(() => new Script(runtime).runInNewContext({
    document: {
      getElementById: (id: string) => id === "documint-mind-map"
        ? { querySelector: () => status }
        : { textContent: "{malformed" },
    },
  }));
  assert.match(status.textContent, /Source links remain available/);
  assert.ok(rendered.markup.includes("<noscript>"));
  assert.ok(rendered.markup.includes("Source files"));
});

test("the original tree is the only layout and dependency inspection stays available", () => {
  const rendered = renderMindMapFragments(fixture());
  assert.doesNotMatch(rendered.markup, /data-mm-layout=/);
  assert.doesNotMatch(rendered.styles, /\.dm-mm-ring/);
  assert.doesNotMatch(rendered.script, /mindMapRadialPositions|layoutMode|semanticZoom/);
  assert.match(rendered.script, /mindMapTreeLayout\(activeRoot, collapsed,/);
  assert.match(rendered.markup, /id="dm-mm-legend" hidden/);
  assert.match(rendered.markup, /data-mm-action="dependencies"/);
  assert.match(rendered.styles, /data-mm-kind="project"/);
  assert.match(rendered.script, /stroke-dasharray/);
});

test("mind map includes explicit depth and keyboard-accessible recenter controls", () => {
  const rendered = renderMindMapFragments(fixture());
  assert.match(rendered.markup, /id="dm-mm-depth" aria-label="Project Map detail level"/);
  assert.match(rendered.markup, /id="dm-mm-overview-camera"/);
  assert.match(rendered.markup, /data-mm-action="recenter"/);
  assert.match(rendered.script, /function focusSource/);
  assert.match(rendered.script, /unique\.slice\(cursor, next\)/);
});
