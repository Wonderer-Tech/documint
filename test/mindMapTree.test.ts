import test from "node:test";
import assert from "node:assert/strict";
import { HTML_MIND_MAP_GEOMETRY_SCRIPT } from "../src/services/htmlMindMapGeometry";

type Node = { id: string; children: Node[] };
type Point = { x: number; y: number; side: number; color: string };
type Bounds = { x: number; y: number; width: number; height: number };
type File = { uses: string[]; usedBy: string[] };
const runtime = new Function(HTML_MIND_MAP_GEOMETRY_SCRIPT + "\nreturn { mindMapTreeLayout, mindMapDependencyRoles, mindMapOverviewGeometry };")() as {
  mindMapTreeLayout: (root: Node, collapsed: Set<string>, width: number, height: number, columnGap: number, rowGap: number, palette: string[]) => { positions: Map<string, Point>; visibleNodes: Node[]; sceneBounds: Bounds };
  mindMapDependencyRoles: (files: Map<string, File>, paths: string[]) => Map<string, string>;
  mindMapOverviewGeometry: (bounds: Bounds, width: number, height: number, camera: {panX: number; panY: number; scale: number; width: number; height: number}) => {scale: number; x: number; y: number; viewport: Bounds};
};
const make = (id: string, children: Node[] = []): Node => ({ id, children });
const layout = (root: Node, collapsed = new Set<string>()) => runtime.mindMapTreeLayout(root, collapsed, 216, 70, 284, 90, ["red", "blue"]);

test("restored two-sided tree matches the original branch coordinates and traversal order", () => {
  const root = make("root", [make("a", [make("a1"), make("a2")]), make("b", [make("b1")]), make("c")]);
  const result = layout(root);
  assert.deepEqual([...result.positions].map(([id, p]) => [id, p.x, p.y]), [
    ["root", 0, 0], ["a", 284, 0], ["a1", 568, -45], ["a2", 568, 45],
    ["b", -284, -45], ["b1", -568, -45], ["c", -284, 45],
  ]);
  assert.deepEqual(result.sceneBounds, {x: -696, y: -100, width: 1392, height: 200});
  assert.deepEqual(result.visibleNodes.map(node => node.id), ["root", "a", "a1", "a2", "b", "b1", "c"]);
});

test("collapsed branches do not reserve hidden rows and root-only view remains finite", () => {
  const root = make("root", [make("a", [make("a1"), make("a2")]), make("b")]);
  const result = layout(root, new Set(["a"]));
  assert.deepEqual([...result.positions.keys()], ["root", "a", "b"]);
  assert.deepEqual(result.sceneBounds, {x: -412, y: -55, width: 824, height: 110});
  const onlyRoot = layout(root, new Set(["root"]));
  assert.deepEqual(onlyRoot.visibleNodes.map(node => node.id), ["root"]);
  assert.deepEqual(onlyRoot.sceneBounds, {x: -128, y: -55, width: 256, height: 110});
});

test("a bounded 581-node tree is deterministic and all visible cards fit without overlap", () => {
  const root = make("root", Array.from({ length: 20 }, (_, i) =>
    make("m" + i, Array.from({ length: 28 }, (_, j) => make(i + ":" + j)))));
  const result = layout(root);
  assert.equal(result.positions.size, 581);
  assert.deepEqual(result, layout(root));
  const points = [...result.positions.values()], bounds = result.sceneBounds;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
    assert.ok(Number.isInteger(a.x / 284));
    assert.ok(a.x - 108 >= bounds.x && a.x + 108 <= bounds.x + bounds.width);
    assert.ok(a.y - 35 >= bounds.y && a.y + 35 <= bounds.y + bounds.height);
    for (let j = i + 1; j < points.length; j++) {
      const b = points[j];
      assert.ok(Math.abs(a.x - b.x) >= 216 || Math.abs(a.y - b.y) >= 70);
    }
  }
});

test("dependency roles distinguish direct, indirect, cyclic and unrelated evidence", () => {
  const files = new Map<string, File>([
    ["a", { uses: ["b", "d"], usedBy: ["c", "e"] }],
    ["b", { uses: ["c"], usedBy: ["a"] }],
    ["c", { uses: ["a"], usedBy: ["b"] }],
    ["d", { uses: ["f"], usedBy: ["a"] }],
    ["e", { uses: ["a"], usedBy: [] }],
    ["f", { uses: [], usedBy: ["d"] }],
    ["g", { uses: [], usedBy: [] }],
  ]);
  const roles = runtime.mindMapDependencyRoles(files, ["a"]);
  assert.equal(roles.get("a"), "selected"); assert.equal(roles.get("b"), "cycle");
  assert.equal(roles.get("c"), "cycle"); assert.equal(roles.get("d"), "uses");
  assert.equal(roles.get("e"), "used-by"); assert.equal(roles.get("f"), "indirect");
  assert.equal(roles.has("g"), false);
});

test("overview geometry projects and clips the camera without changing scene bounds", () => {
  const bounds = {x: -1000, y: -500, width: 2000, height: 1000};
  const snapshot = {...bounds};
  const all = runtime.mindMapOverviewGeometry(bounds, 160, 100, {panX: 500, panY: 250, scale: .5, width: 1000, height: 500});
  assert.ok(Math.abs(all.scale - .074) < 1e-10);
  assert.ok(Math.abs(all.viewport.width - 148) < 1e-9);
  const partial = runtime.mindMapOverviewGeometry(bounds, 160, 100, {panX: 0, panY: 0, scale: 1, width: 500, height: 250});
  assert.ok(partial.viewport.width > 0 && partial.viewport.width < all.viewport.width);
  const outside = runtime.mindMapOverviewGeometry(bounds, 160, 100, {panX: 100000, panY: 100000, scale: 1, width: 500, height: 250});
  assert.equal(outside.viewport.width, 0);
  assert.equal(outside.viewport.height, 0);
  assert.deepEqual(bounds, snapshot);
});
