import test from "node:test";
import assert from "node:assert/strict";
import { HTML_MIND_MAP_RADIAL_SCRIPT } from "../src/services/htmlMindMapRadial";

type Node = { id: string; children: Node[]; fileCount?: number };
type Point = { x: number; y: number; radius?: number; angle: number };
type File = { uses: string[]; usedBy: string[] };
const runtime = new Function(HTML_MIND_MAP_RADIAL_SCRIPT + "\nreturn { mindMapRadialPositions, mindMapDependencyRoles, mindMapOverviewGeometry };")() as {
  mindMapRadialPositions: (root: Node, width: number, height: number, palette: string[]) => Map<string, Point>;
  mindMapDependencyRoles: (files: Map<string, File>, paths: string[]) => Map<string, string>;
  mindMapOverviewGeometry: (bounds: { x: number; y: number; width: number; height: number }, width: number, height: number, camera: {panX: number; panY: number; scale: number; width: number; height: number}) => {scale: number; x: number; y: number; viewport: {x: number; y: number; width: number; height: number}};
};
const make = (id: string, children: Node[] = [], fileCount?: number): Node => ({ id, children, fileCount });
const layout = (root: Node) => runtime.mindMapRadialPositions(root, 216, 70, ["red", "blue"]);

test("adaptive radial rings are deterministic, finite and collision-free for a bounded 600-node map", () => {
  const root = make("root", Array.from({ length: 18 }, (_, i) =>
    make("m" + i, Array.from({ length: i === 0 ? 200 : 20 }, (_, j) => make(i + ":" + j)), i === 0 ? 3000 : 20)));
  const first = layout(root), second = layout(root);
  assert.deepEqual(first, second);
  assert.deepEqual([first.get("root")!.x, first.get("root")!.y], [0, 0]);
  const points = Array.from(first.values());
  for (let i = 0; i < points.length; i++) {
    assert.ok(Number.isFinite(points[i].x) && Number.isFinite(points[i].y));
    for (let j = i + 1; j < points.length; j++) {
      assert.ok(Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) >= 2 * Math.hypot(128, 35) + 19);
    }
  }
});
test("radial sectors are weighted by actual module file count rather than sampled file count", () => {
  const root = make("root", [make("big", [make("b1"), make("b2")], 1000), make("small", [make("s1"), make("s2")], 2)]);
  const positions = layout(root);
  assert.ok(Math.abs(positions.get("b1")!.angle - positions.get("b2")!.angle) >
    Math.abs(positions.get("s1")!.angle - positions.get("s2")!.angle));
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
