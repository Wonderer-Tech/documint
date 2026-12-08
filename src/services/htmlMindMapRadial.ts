/** Deterministic, offline radial geometry and dependency classification.
 * Keep the layout independent of expansion state: all nodes reserve their sectors.
 * The viewer projects only the currently expanded portion of this geometry.
 */
export const HTML_MIND_MAP_RADIAL_SCRIPT = String.raw`
function mindMapRadialPositions(root, width, height, palette) {
  var points = new Map(), weights = new Map(), rings = [];
  var tau = Math.PI * 2;
  // Include the toggle's outer extent, text/card bounds and a clearance margin.
  var clearance = 2 * Math.hypot(width / 2 + 20, height / 2) + 20;
  function weigh(node) {
    var leaves = node.children.length ? node.children.reduce(function (n, child) { return n + weigh(child); }, 0) : 1;
    var value = Math.max(leaves, Number.isFinite(node.fileCount) ? node.fileCount : 1);
    weights.set(node.id, value);
    return value;
  }
  weigh(root);
  points.set(root.id, { x: 0, y: 0, side: 0, angle: -Math.PI / 2, depth: 0, color: palette[0] });
  function place(node, depth, start, span, color) {
    if (!node.children.length) return;
    // At each level blend equal allocation with descendant weight. Very large
    // modules get room without completely starving small modules.
    var values = node.children.map(function (child) { return Math.sqrt(weights.get(child.id)); });
    var total = values.reduce(function (n, value) { return n + value; }, 0);
    var cursor = start;
    node.children.forEach(function (child, index) {
      var childSpan = span * (.35 / values.length + .65 * values[index] / total);
      var angle = cursor + childSpan / 2;
      var childColor = depth === 1 ? palette[index % palette.length] : color;
      var point = { x: 0, y: 0, angle: angle, side: Math.cos(angle) < 0 ? -1 : 1, depth: depth, color: childColor };
      points.set(child.id, point);
      (rings[depth] || (rings[depth] = [])).push(point);
      place(child, depth + 1, cursor, childSpan, childColor);
      cursor += childSpan;
    });
  }
  place(root, 1, -Math.PI / 2 - Math.PI, tau, palette[0]);
  var radius = 0;
  for (var depth = 1; depth < rings.length; depth++) {
    var ring = rings[depth] || [];
    if (!ring.length) continue;
    ring.sort(function (a, b) { return a.angle - b.angle; });
    var minGap = tau;
    for (var i = 0; i < ring.length; i++) {
      var next = i + 1 < ring.length ? ring[i + 1].angle : ring[0].angle + tau;
      minGap = Math.min(minGap, next - ring[i].angle);
    }
    // The chord between neighboring card centers is at least clearance.
    // Different rings are separated by at least clearance too, so all card
    // bounding circles are disjoint, including branches currently collapsed.
    var chordRadius = ring.length > 1 ? clearance / (2 * Math.sin(Math.max(1e-12, minGap) / 2)) : 0;
    radius = Math.max(radius + clearance, chordRadius);
    ring.forEach(function (point) {
      point.x = radius * Math.cos(point.angle);
      point.y = radius * Math.sin(point.angle);
      point.radius = radius;
    });
  }
  return points;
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
