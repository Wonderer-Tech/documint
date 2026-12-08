/** Shared offline browser geometry and verified dependency classification. */
export const HTML_MIND_MAP_GEOMETRY_SCRIPT = String.raw`
/** Balanced two-sided tree layout from the original interactive Mind Map.
 * Measure visible subtrees once, then position them in logical columns.
 * Expansion may reflow branches; document/keyboard order never changes.
 */
function mindMapTreeLayout(root, collapsed, nodeWidth, nodeHeight, columnGap, rowGap, palette) {
  var positions = new Map(), heightsById = new Map(), visibleNodes = [];
  function children(node) { return collapsed.has(node.id) ? [] : node.children; }
  function measure(node) {
    var kids = children(node);
    var height = kids.length ? Math.max(rowGap, kids.reduce(function (sum, child) { return sum + measure(child); }, 0)) : rowGap;
    heightsById.set(node.id, height);
    return height;
  }
  // Collect keyboard order separately from postorder height measurement.
  measure(root);
  (function walk(node) { visibleNodes.push(node); children(node).forEach(walk); })(root);
  function position(node, side, depth, top, color) {
    var height = heightsById.get(node.id);
    positions.set(node.id, { x: side * depth * columnGap, y: top + height / 2, side: side, color: color });
    var cursor = top;
    children(node).forEach(function (child) {
      position(child, side, depth + 1, cursor, color);
      cursor += heightsById.get(child.id);
    });
  }
  positions.set(root.id, { x: 0, y: 0, side: 0, color: palette[0] });
  var sides = [[], []], heights = [0, 0];
  children(root).forEach(function (child, index) {
    var side = heights[0] <= heights[1] ? 0 : 1;
    var height = heightsById.get(child.id);
    sides[side].push({ node: child, color: palette[index % palette.length], height: height });
    heights[side] += height;
  });
  sides.forEach(function (branches, index) {
    var cursor = -heights[index] / 2;
    branches.forEach(function (branch) {
      position(branch.node, index === 0 ? 1 : -1, 1, cursor, branch.color);
      cursor += branch.height;
    });
  });
  var xs = [], ys = [];
  positions.forEach(function (point) { xs.push(point.x); ys.push(point.y); });
  var left = Math.min.apply(null, xs) - nodeWidth / 2 - 20;
  var top = Math.min.apply(null, ys) - nodeHeight / 2 - 20;
  var sceneBounds = {
    x: left, y: top,
    width: Math.max.apply(null, xs) + nodeWidth / 2 + 20 - left,
    height: Math.max.apply(null, ys) + nodeHeight / 2 + 20 - top
  };
  return { positions: positions, visibleNodes: visibleNodes, sceneBounds: sceneBounds };
}

/** Project a scene and its current viewport into a bounded overview. */
function mindMapOverviewGeometry(bounds, width, height, camera) {
  var pad = 6;
  var scale = Math.min((width - pad * 2) / Math.max(1, bounds.width), (height - pad * 2) / Math.max(1, bounds.height));
  var x = (width - bounds.width * scale) / 2 - bounds.x * scale;
  var y = (height - bounds.height * scale) / 2 - bounds.y * scale;
  var x0 = bounds.x * scale + x, x1 = (bounds.x + bounds.width) * scale + x;
  var y0 = bounds.y * scale + y, y1 = (bounds.y + bounds.height) * scale + y;
  var clamp = function (value, lo, hi) { return Math.max(lo, Math.min(hi, value)); };
  var left = clamp((-camera.panX / camera.scale) * scale + x, x0, x1);
  var top = clamp((-camera.panY / camera.scale) * scale + y, y0, y1);
  var right = clamp(((camera.width - camera.panX) / camera.scale) * scale + x, x0, x1);
  var bottom = clamp(((camera.height - camera.panY) / camera.scale) * scale + y, y0, y1);
  return { scale: scale, x: x, y: y, viewport: { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) } };
}

function mindMapDependencyRoles(files, selectedPaths) {
  var selected = new Set(selectedPaths.filter(function (path) { return files.has(path); }));
  var directUses = new Set(), directUsers = new Set(), result = new Map();
  function adjacent(path, key) {
    var file = files.get(path);
    return file ? (file[key] || []).filter(function (target) { return files.has(target); }) : [];
  }
  selected.forEach(function (path) {
    adjacent(path, 'uses').forEach(function (target) { directUses.add(target); });
    adjacent(path, 'usedBy').forEach(function (target) { directUsers.add(target); });
  });
  function reachable(key) {
    var visited = new Set(selected), queue = Array.from(selected);
    for (var i = 0; i < queue.length; i++) {
      adjacent(queue[i], key).forEach(function (target) {
        if (!visited.has(target)) { visited.add(target); queue.push(target); }
      });
    }
    return visited;
  }
  var forward = reachable('uses'), reverse = reachable('usedBy');
  files.forEach(function (_, path) {
    if (selected.has(path)) result.set(path, 'selected');
    else if (selected.size === 1 && forward.has(path) && reverse.has(path)) result.set(path, 'cycle');
    else if (directUses.has(path) && directUsers.has(path)) result.set(path, 'both');
    else if (directUses.has(path)) result.set(path, 'uses');
    else if (directUsers.has(path)) result.set(path, 'used-by');
    else if (forward.has(path) || reverse.has(path)) result.set(path, 'indirect');
  });
  return result;
}
`;
