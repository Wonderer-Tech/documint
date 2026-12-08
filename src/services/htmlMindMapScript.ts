import { HTML_MIND_MAP_RADIAL_SCRIPT } from "./htmlMindMapRadial";

/** Offline browser runtime. No model content is interpreted as HTML or executable code. */
export const HTML_MIND_MAP_SCRIPT = String.raw`
(function () {
  'use strict';
  ${HTML_MIND_MAP_RADIAL_SCRIPT}
  var host = document.getElementById('documint-mind-map');
  var payload = document.getElementById('dm-mindmap-data');
  if (!host || !payload) return;
  var status = host.querySelector('#dm-mm-status');
  try {
    var data = JSON.parse(payload.textContent || '{}');
    if (!data.local || !data.local.root || !Array.isArray(data.files)) throw new Error('Invalid map data');
    var NS = 'http://www.w3.org/2000/svg';
    var svg = host.querySelector('.dm-mm-canvas');
    var world = host.querySelector('.dm-mm-world');
    var stage = host.querySelector('.dm-mm-canvas-wrap');
    var details = host.querySelector('#dm-mm-details');
    var search = host.querySelector('#dm-mm-search');
    var searchCount = host.querySelector('#dm-mm-search-count');
    var coverage = host.querySelector('#dm-mm-coverage');
    var zoomValue = host.querySelector('#dm-mm-zoom-value');
    var palette = ['#389e82', '#7a83c9', '#be8750', '#5296b9', '#ae73a2', '#779849'];
    var files = new Map(data.files.map(function (file) { return [file.path, file]; }));
    var hrefs = new Map(data.sourceHrefs || []);
    var mode = data.ai ? 'ai' : 'local';
    var currentTree, nodes, parentById, depthById, allNodes, collapsed, selected, positions, visibleNodes, references;
    var activeRoot, layoutMode = 'radial', dependencyMode = false, dependencyLayer;
    var focusHistory = [], virtualIds = [], focusSequence = 0, manualBranches = new Set();
    var zoomIntent = 1, semanticLevel = 1, previousVisible = new Set(), radialGeometry = new WeakMap();
    var panX = 0, panY = 0, scale = 1, viewportWidth = 0, viewportHeight = 0;
    var matchIds = [], matchIndex = -1, query = '', searchTimer, offMapMatches = new Map();
    var sceneBounds = { x: -120, y: -40, width: 240, height: 80 };
    var pointer = null, pointers = new Map(), pinch = null, suppressClick = false;
    var fullscreenState = null, exportBusy = false;
    var nodeWidth = 216, nodeHeight = 70, columnGap = 284, rowGap = 90;

    function element(tag, className, text) {
      var item = document.createElement(tag);
      if (className) item.className = className;
      if (text !== undefined) item.textContent = String(text);
      return item;
    }
    function vector(tag, attributes, text) {
      var item = document.createElementNS(NS, tag);
      Object.keys(attributes || {}).forEach(function (key) { item.setAttribute(key, String(attributes[key])); });
      if (text !== undefined) item.textContent = String(text);
      return item;
    }
    function announce(text) { status.textContent = text; }
    function plural(number, label) { return number + ' ' + label + (number === 1 ? '' : 's'); }
    function children(node) { return collapsed.has(node.id) ? [] : node.children; }
    function walkTree(node, visit, depth) { visit(node, depth || 0); node.children.forEach(function (child) { walkTree(child, visit, (depth || 0) + 1); }); }
    function displayFile(path) { var file = files.get(path); return file && file.displayName || path.split('/').pop() || path; }
    function selectMode(next) {
      mode = next === 'ai' && data.ai ? 'ai' : 'local';
      currentTree = data[mode]; activeRoot = currentTree.root;
      focusHistory = []; virtualIds = []; manualBranches.clear(); zoomIntent = 1; semanticLevel = 1; previousVisible.clear();
      nodes = new Map(); parentById = new Map(); depthById = new Map(); allNodes = []; collapsed = new Set(); references = new Map();
      function visit(node, parent, depth) {
        nodes.set(node.id, node); depthById.set(node.id, depth); allNodes.push(node);
        if (parent) parentById.set(node.id, parent.id);
        if (depth >= 1 && node.children.length) collapsed.add(node.id);
        node.children.forEach(function (child) { visit(child, node, depth + 1); });
        var sources = [], seen = new Set();
        node.sources.concat.apply(node.sources, node.children.map(function (child) { return references.get(child.id); })).forEach(function (source) {
          var key = source.path + '\0' + (source.symbol || '') + '\0' + (source.line || '');
          if (!seen.has(key)) { seen.add(key); sources.push(source); }
        });
        references.set(node.id, sources);
      }
      visit(currentTree.root, null, 0);
      selected = currentTree.root.id;
      query = ''; search.value = ''; matchIds = []; matchIndex = -1; offMapMatches.clear();
      host.querySelectorAll('[data-mm-view]').forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.getAttribute('data-mm-view') === mode));
      });
      host.querySelector('#dm-mm-provenance').textContent = mode === 'ai'
        ? 'AI concepts are interpretations. File and symbol references are checked against this source snapshot; the explanations still need human review.'
        : 'Source map · Built locally from detected modules, files and declarations. Branches show organization, not runtime call order.';
      updateSearchControls(); updateNavigation();
      draw(); fit(true); inspect(nodes.get(selected));
      announce(mode === 'ai' ? 'AI concepts ready.' : 'Source map ready.');
    }

    // Balance top-level branches around the project; retain input order within each branch.
    function treeLayout() {
      positions = new Map(); visibleNodes = [];
      function measure(node) {
        var kids = children(node);
        return kids.length ? Math.max(rowGap, kids.reduce(function (total, child) { return total + measure(child); }, 0)) : rowGap;
      }
      function position(node, side, depth, top, branchColor) {
        var height = measure(node);
        positions.set(node.id, { x: side * depth * columnGap, y: top + height / 2, side: side, color: branchColor });
        visibleNodes.push(node);
        var cursor = top;
        children(node).forEach(function (child) {
          position(child, side, depth + 1, cursor, branchColor);
          cursor += measure(child);
        });
      }
      var root = activeRoot;
      positions.set(root.id, { x: 0, y: 0, side: 0, color: palette[0] });
      visibleNodes.push(root);
      var sides = [[], []], heights = [0, 0];
      children(root).forEach(function (child, index) {
        var sideIndex = heights[0] <= heights[1] ? 0 : 1;
        var height = measure(child);
        sides[sideIndex].push({ node: child, color: palette[index % palette.length], height: height });
        heights[sideIndex] += height;
      });
      sides.forEach(function (branches, sideIndex) {
        var cursor = -heights[sideIndex] / 2;
        branches.forEach(function (branch) {
          position(branch.node, sideIndex === 0 ? 1 : -1, 1, cursor, branch.color);
          cursor += branch.height;
        });
      });
      // Keyboard order follows the logical hierarchy, independent of its left/right layout.
      visibleNodes = [];
      (function walk(node) { visibleNodes.push(node); children(node).forEach(walk); })(root);
      var xs = [], ys = [];
      positions.forEach(function (point) { xs.push(point.x); ys.push(point.y); });
      var left = Math.min.apply(null, xs) - nodeWidth / 2 - 20;
      var top = Math.min.apply(null, ys) - nodeHeight / 2 - 20;
      sceneBounds = { x: left, y: top, width: Math.max.apply(null, xs) + nodeWidth / 2 + 20 - left, height: Math.max.apply(null, ys) + nodeHeight / 2 + 20 - top };
    }

    function layout() {
      if (layoutMode === 'tree') { treeLayout(); return; }
      var all = radialGeometry.get(activeRoot);
      if (!all) { all = mindMapRadialPositions(activeRoot, nodeWidth, nodeHeight, palette); radialGeometry.set(activeRoot, all); }
      positions = new Map(); visibleNodes = [];
      (function visit(node) {
        positions.set(node.id, all.get(node.id)); visibleNodes.push(node);
        children(node).forEach(visit);
      })(activeRoot);
      var xs = [], ys = [];
      positions.forEach(function (point) { xs.push(point.x); ys.push(point.y); });
      var left = Math.min.apply(null, xs) - nodeWidth / 2 - 25, top = Math.min.apply(null, ys) - nodeHeight / 2 - 25;
      sceneBounds = { x: left, y: top, width: Math.max.apply(null, xs) + nodeWidth / 2 + 25 - left, height: Math.max.apply(null, ys) + nodeHeight / 2 + 25 - top };
    }
    function updateNavigation() {
      host.querySelector('#dm-mm-breadcrumb').textContent = focusHistory.map(function (item) { return item.root.label; }).concat([activeRoot.label]).join(' / ');
      host.querySelector('#dm-mm-detail-level').textContent = ['Overview', 'Files / features', 'Symbols / concepts', 'Deep detail', 'Full detail'][semanticLevel - 1];
      host.querySelector('#dm-mm-depth').value = String(semanticLevel);
      host.querySelector('[data-mm-action="back"]').disabled = !focusHistory.length;
      host.querySelector('[data-mm-action="home"]').disabled = !focusHistory.length;
      host.querySelector('[data-mm-action="focus"]').disabled = selected === activeRoot.id;
      host.querySelectorAll('[data-mm-layout]').forEach(function (control) {
        control.setAttribute('aria-pressed', String(control.getAttribute('data-mm-layout') === layoutMode));
      });
      host.querySelector('[data-mm-action="dependencies"]').setAttribute('aria-pressed', String(dependencyMode));
      host.querySelector('#dm-mm-legend').hidden = !dependencyMode;
    }
    function relationColor(role) {
      return { selected:'#389e82', uses:'#4589d3', 'used-by':'#c58639', indirect:'#9570c9', cycle:'#dc6262', both:'#a46bb0' }[role] || '';
    }
    function highlightDependencies() {
      if (!dependencyLayer) return;
      dependencyLayer.replaceChildren();
      var node = nodes.get(selected);
      var anchors = node && node.id !== currentTree.root.id
        ? (node.sources.length ? node.sources : (references.get(node.id) || [])).map(function (source) { return source.path; }) : [];
      var roles = dependencyMode ? mindMapDependencyRoles(files, anchors) : new Map();
      var directPaths = new Set();
      if (dependencyMode) anchors.forEach(function (anchor) {
        var file = files.get(anchor);
        if (file) file.uses.concat(file.usedBy).forEach(function (path) { directPaths.add(path); });
      });
      var selectedPoint = positions.get(selected), edgeCount = 0;
      world.querySelectorAll('[data-mm-node]').forEach(function (group) {
        var id = group.getAttribute('data-mm-node'), item = nodes.get(id), role = '';
        if (dependencyMode && roles.size && item) {
          if (id === selected) role = 'selected';
          else {
            var priority = ['cycle','both','uses','used-by','selected','indirect'];
            var found = new Set(item.sources.map(function (source) { return roles.get(source.path); }));
            role = priority.find(function (name) { return found.has(name); }) || '';
            if (!role) role = (references.get(id) || []).some(function (source) { return roles.has(source.path); }) ? 'context' : 'unrelated';
          }
        }
        if (role) group.setAttribute('data-mm-relation', role); else group.removeAttribute('data-mm-relation');
        group.style.setProperty('--mm-relation', relationColor(role));
        if (role) group.setAttribute('aria-description', 'Dependency relation: ' + role); else group.removeAttribute('aria-description');
        if (!selectedPoint || id === selected || edgeCount >= 100 || !['uses','used-by','cycle','both'].includes(role)) return;
        // Show only verified direct relationships as overlays. A cycle can
        // contain indirect links, so red nodes alone never imply a direct edge.
        var point = positions.get(id), direct = item.sources.some(function (source) { return directPaths.has(source.path); });
        if (!point || !direct) return;
        dependencyLayer.appendChild(vector('path', { class: 'dm-mm-relation-edge', stroke: relationColor(role), d: 'M ' + selectedPoint.x + ' ' + selectedPoint.y + ' L ' + point.x + ' ' + point.y }));
        edgeCount++;
      });
    }

    // Focus is a bounded drill-down, not a mutation of the source tree.
    // File roots expose detected symbols and direct, verified dependencies.
    function createFileFocus(node) {
      var source = node.sources[0], file = source && files.get(source.path);
      if (node.kind !== 'file' && (node.children.length || !node.sources.length)) return node;
      if (!file) return node;
      var prefix = 'focus-' + (++focusSequence) + '-', nextId = 0;
      function make(label, kind, refs, kids, description) {
        return { id: prefix + (++nextId), label: label, kind: kind, provenance: 'source', sources: refs, children: kids, description: description };
      }
      var groups = [];
      function group(name, items, total) {
        if (items.length) groups.push(make(name + ' (' + total + ')', 'group', [], items, total > items.length ? 'Showing the first ' + items.length + ' entries; the complete evidence is available in file details.' : undefined));
      }
      var sourcePaths = Array.from(new Set(node.sources.map(function (item) { return item.path; }))).filter(function (path) { return files.has(path); });
      if (node.kind !== 'file') {
        group('Referenced files', sourcePaths.slice(0, 24).map(function (path) {
          return make(displayFile(path), 'file', [{ path: path }], [], path);
        }), sourcePaths.length);
      }
      // A multi-file concept is not equivalent to its first source file.
      // It can be explored through Referenced files; a single-file focus can
      // also expose that file's exact symbols and dependencies.
      if (sourcePaths.length === 1) {
      group('Symbols', file.symbols.slice(0, 32).map(function (symbol) {
        return make(symbol.name, 'concept', [{ path: file.path, symbol: symbol.name, line: symbol.line }], [], symbol.kind + ' · line ' + symbol.line);
      }), file.symbols.length);
      [['Uses', file.uses], ['Used by', file.usedBy]].forEach(function (pair) {
        var paths = pair[1].filter(function (path) { return files.has(path); });
        group(pair[0], paths.slice(0, 32).map(function (path) {
          return make(displayFile(path), 'file', [{ path: path }], [], path);
        }), paths.length);
      });
      }
      var root = node.kind === 'file'
        ? make(displayFile(file.path), 'file', [{ path: file.path }], groups, file.description && file.description.text)
        : { id: prefix + (++nextId), label: node.label, kind: node.kind, provenance: node.provenance, sources: node.sources.slice(), children: groups, description: node.description };
      function register(item, parent, depth) {
        nodes.set(item.id, item); virtualIds.push(item.id); depthById.set(item.id, depth);
        if (parent) parentById.set(item.id, parent.id);
        item.children.forEach(function (child) { register(child, item, depth + 1); });
        references.set(item.id, item.sources.concat.apply(item.sources, item.children.map(function (child) { return references.get(child.id); })));
      }
      register(root, null, 0);
      return root;
    }
    function focusSource(path, reference) {
      if (!files.has(path)) return;
      var current = nodes.get(selected);
      if (current && current.id === activeRoot.id && current.kind === 'file' &&
          current.sources.length === 1 && current.sources[0].path === path) {
        announce('Already focused on ' + displayFile(path) + '.');
        return;
      }
      // Files outside the bounded tree remain explorable via the full source index.
      var focused = focusView(null, { id: 'source-focus-' + (++focusSequence), label: displayFile(path),
        kind: 'file', provenance: 'source', sources: [{ path: path }], children: [] });
      if (focused && reference && reference.line) showFile(path, reference, false);
    }
    function focusView(id, sourceNode) {
      var node = sourceNode || nodes.get(id);
      if (!node || node.id === activeRoot.id) return false;
      if (focusHistory.length >= 12) { announce('Focus history is full. Use Back or Project first.'); return false; }
      focusHistory.push({ root: activeRoot, collapsed: new Set(collapsed), manual: new Set(manualBranches), selected: selected, virtualCount: virtualIds.length, semanticLevel: semanticLevel, zoomIntent: zoomIntent, camera: [panX, panY, scale, viewportWidth, viewportHeight] });
      activeRoot = createFileFocus(node); selected = activeRoot.id; previousVisible.clear();
      manualBranches = new Set(); collapsed = new Set();
      walkTree(activeRoot, function (item, depth) { if (depth >= 1 && item.children.length) collapsed.add(item.id); });
      semanticLevel = 1; zoomIntent = 1; draw(); fit(); focusNode(selected, false, false);
      announce('Focus: ' + activeRoot.label + '. Use Back or Project to return.');
      return true;
    }
    function backFocus(home) {
      if (!focusHistory.length) return;
      var previous = home ? focusHistory[0] : focusHistory[focusHistory.length - 1];
      if (home) focusHistory.length = 0; else focusHistory.pop();
      while (virtualIds.length > previous.virtualCount) {
        var id = virtualIds.pop(); nodes.delete(id); parentById.delete(id); depthById.delete(id); references.delete(id);
      }
      activeRoot = previous.root; collapsed = previous.collapsed; manualBranches = previous.manual; previousVisible.clear();
      selected = previous.selected; semanticLevel = previous.semanticLevel; zoomIntent = previous.zoomIntent;
      draw(); measureViewport();
      if (previous.camera && previous.camera[3] === viewportWidth && previous.camera[4] === viewportHeight) {
        panX = previous.camera[0]; panY = previous.camera[1]; scale = previous.camera[2]; updateTransform();
      } else fit();
      focusNode(selected, false, false); announce('Returned to ' + activeRoot.label + '.');
    }
    function semanticZoom(factor) {
      if (layoutMode !== 'radial') return;
      zoomIntent = Math.max(.5, Math.min(10, zoomIntent * factor));
      var level = zoomIntent < 1.5 ? 1 : zoomIntent < 2.3 ? 2 : zoomIntent < 3.6 ? 3 : zoomIntent < 5.5 ? 4 : 5;
      setDetailLevel(level, false);
    }
    function setDetailLevel(level, explicit) {
      if (!Number.isInteger(level) || level < 1 || level > 5 || (!explicit && level === semanticLevel)) return;
      if (explicit) zoomIntent = [1, 1.8, 2.8, 4.2, 6][level - 1];
      // A deeper zoom on a selected file drills into its actual symbols and
      // dependencies; zooming the project root never fabricates symbol nodes.
      var selectedNode = nodes.get(selected), drilled = false;
      if (level >= 3 && selectedNode && (selectedNode.kind === 'file' || (!selectedNode.children.length && selectedNode.sources.length)) && selected !== activeRoot.id && focusHistory.length < 12) {
        var intent = zoomIntent;
        focusView(selected); drilled = true;
        zoomIntent = intent;
      }
      if (explicit) manualBranches.clear();
      semanticLevel = level;
      var protectedIds = new Set(), ancestor = selected;
      while (ancestor) { protectedIds.add(ancestor); if (ancestor === activeRoot.id) break; ancestor = parentById.get(ancestor); }
      walkTree(activeRoot, function (item, depth) {
        if (!item.children.length || manualBranches.has(item.id)) return;
        if (depth < level || protectedIds.has(item.id)) collapsed.delete(item.id);
        else collapsed.add(item.id);
      });
      draw(); if (drilled || explicit) fit(); updateNavigation(); announce('Detail level ' + level + ' of 5.');
    }

    function shortLines(label) {
      var text = String(label).replace(/\s+/g, ' ').trim();
      var max = 26;
      if (text.length <= max) return [text];
      var split = text.lastIndexOf(' ', max);
      if (split < max / 2) split = text.lastIndexOf('/', max) + 1;
      if (split < max / 2) split = max;
      var first = text.slice(0, split).trim(), second = text.slice(split).trim();
      return [first, second.length > max ? second.slice(0, max - 1) + '…' : second];
    }
    function nodeMeta(node) {
      if (node.id === currentTree.root.id) return plural(currentTree.mappedFileCount, 'mapped file');
      if (node.kind === 'module' && Number.isFinite(node.fileCount)) return plural(node.fileCount, 'source file');
      if (node.kind === 'file' && node.sources[0] && files.has(node.sources[0].path)) {
        var file = files.get(node.sources[0].path);
        return file.language + ' · ' + plural(file.symbols.length, 'symbol');
      }
      return node.children.length ? plural(node.children.length, 'branch') : plural(new Set(node.sources.map(function (source) { return source.path; })).size, 'source file');
    }
    function draw() {
      layout();
      world.replaceChildren();
      var guideLayer = vector('g', { 'aria-hidden': 'true', class: 'dm-mm-guide-layer' });
      if (layoutMode === 'radial') {
        var radii = new Set();
        positions.forEach(function (point) { if (point.radius) radii.add(point.radius); });
        radii.forEach(function (radius) {
          // Guides never increase the fit bounds or affect exported framing.
          if (-radius >= sceneBounds.x && radius <= sceneBounds.x + sceneBounds.width &&
              -radius >= sceneBounds.y && radius <= sceneBounds.y + sceneBounds.height) {
            guideLayer.appendChild(vector('circle', { class: 'dm-mm-ring', cx: 0, cy: 0, r: radius }));
          }
        });
      }
      world.appendChild(guideLayer);
      var edgeLayer = vector('g', { 'aria-hidden': 'true' });
      visibleNodes.forEach(function (node) {
        var parentId = parentById.get(node.id);
        if (node.id === activeRoot.id || !parentId || !positions.has(parentId)) return;
        var from = positions.get(parentId), to = positions.get(node.id), side = to.side;
        var startX = from.x + side * nodeWidth / 2, endX = to.x - side * nodeWidth / 2;
        var middle = (startX + endX) / 2;
        var path = 'M ' + startX + ' ' + from.y + ' C ' + middle + ' ' + from.y + ', ' + middle + ' ' + to.y + ', ' + endX + ' ' + to.y;
        if (layoutMode === 'radial') {
          var dx = to.x - from.x, dy = to.y - from.y;
          var edge = Math.min(nodeWidth / 2 / Math.max(.001, Math.abs(dx)), nodeHeight / 2 / Math.max(.001, Math.abs(dy)));
          var aX = from.x + dx * edge, aY = from.y + dy * edge, bX = to.x - dx * edge, bY = to.y - dy * edge;
          path = 'M ' + aX + ' ' + aY + ' Q ' + (from.x + dx * .55) + ' ' + (from.y + dy * .35) + ' ' + bX + ' ' + bY;
        }
        edgeLayer.appendChild(vector('path', { class: 'dm-mm-edge', stroke: to.color, d: path }));
      });
      world.appendChild(edgeLayer);
      dependencyLayer = vector('g', { 'aria-hidden': 'true' }); world.appendChild(dependencyLayer);
      var animate = visibleNodes.length <= 160 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      visibleNodes.forEach(function (node) {
        var point = positions.get(node.id), parent = node.id === activeRoot.id ? null : nodes.get(parentById.get(node.id));
        var group = vector('g', {
          'data-mm-kind': node.id === activeRoot.id ? 'project' : node.kind,
          class: 'dm-mm-node' + (node.id === activeRoot.id ? ' dm-mm-root' : '') + (matchIds.indexOf(node.id) >= 0 ? ' dm-mm-match' : ''),
          'data-mm-node': node.id, transform: 'translate(' + point.x + ' ' + point.y + ')',
          role: 'treeitem', tabindex: node.id === selected ? '0' : '-1',
          'aria-label': node.label + '. ' + nodeMeta(node), 'aria-selected': String(node.id === selected),
          'aria-level': depthById.get(node.id) - depthById.get(activeRoot.id) + 1, 'aria-setsize': parent ? parent.children.length : 1,
          'aria-posinset': parent ? parent.children.indexOf(node) + 1 : 1,
        });
        if (node.children.length) group.setAttribute('aria-expanded', String(!collapsed.has(node.id)));
        group.style.setProperty('--mm-branch', point.color);
        group.appendChild(vector('title', {}, node.label));
        group.appendChild(vector('rect', { class: 'dm-mm-node-body', x: -nodeWidth / 2, y: -nodeHeight / 2, width: nodeWidth, height: nodeHeight, rx: node.id === activeRoot.id ? 22 : 12, stroke: point.color }));
        group.appendChild(vector('rect', { class: 'dm-mm-node-stripe', x: -nodeWidth / 2 + 9, y: -18, width: 4, height: 36, rx: 2, fill: point.color, opacity: '.9' }));
        var label = vector('text', { class: 'dm-mm-node-label', x: -nodeWidth / 2 + 24, y: -10, 'aria-hidden': 'true' });
        var lines = shortLines(node.label);
        lines.forEach(function (line, index) { label.appendChild(vector('tspan', { x: -nodeWidth / 2 + 24, y: lines.length === 1 ? -5 : -13 + index * 14 }, line)); });
        group.appendChild(label);
        group.appendChild(vector('text', { class: 'dm-mm-node-meta', x: -nodeWidth / 2 + 24, y: 22, 'aria-hidden': 'true' }, nodeMeta(node)));
        if (node.children.length) {
          var toggleX = (point.side || 1) * (nodeWidth / 2 + 5);
          var toggle = vector('g', { 'data-mm-toggle': node.id, 'aria-hidden': 'true' });
          toggle.appendChild(vector('circle', { class: 'dm-mm-toggle-body', cx: toggleX, cy: 0, r: 11, stroke: point.color }));
          toggle.appendChild(vector('text', { class: 'dm-mm-toggle-label', x: toggleX, y: 4.5, 'text-anchor': 'middle' }, collapsed.has(node.id) ? '+' : '−'));
          group.appendChild(toggle);
        }
        world.appendChild(group);
        if (animate && !previousVisible.has(node.id) && typeof group.animate === 'function') group.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
      });
      previousVisible = new Set(visibleNodes.map(function (node) { return node.id; }));
      // Browser font metrics keep long paths and wide Unicode labels inside their cards.
      world.querySelectorAll('.dm-mm-node-label tspan').forEach(function (line) {
        if (typeof line.getComputedTextLength !== 'function' || line.getComputedTextLength() <= nodeWidth - 44) return;
        var characters = Array.from(line.textContent), low = 0, high = characters.length;
        while (low < high) {
          var middle = Math.ceil((low + high) / 2); line.textContent = characters.slice(0, middle).join('') + '…';
          if (line.getComputedTextLength() <= nodeWidth - 44) low = middle; else high = middle - 1;
        }
        line.textContent = characters.slice(0, low).join('') + '…';
      });
      highlightDependencies(); updateNavigation(); refreshNavigator(); updateTransform();
      coverage.textContent = plural(visibleNodes.length, 'visible node') + ' · ' + currentTree.mappedFileCount + ' of ' + data.files.length + ' source files mapped' + (currentTree.omittedFileCount ? ' · ' + plural(currentTree.omittedFileCount, 'file') + ' outside this view' : '');
    }
    var navigatorGeometry;
    function refreshNavigator() {
      var group = host.querySelector('#dm-mm-overview-nodes');
      var camera = host.querySelector('#dm-mm-overview-camera');
      if (!group || !camera) return;
      navigatorGeometry = mindMapOverviewGeometry(sceneBounds, 160, 100, {
        panX: panX, panY: panY, scale: scale, width: viewportWidth, height: viewportHeight
      });
      group.replaceChildren();
      // Rebuild only when layout or selection changes; camera updates stay O(1).
      visibleNodes.forEach(function (node) {
        var point = positions.get(node.id);
        group.appendChild(vector('circle', {
          cx: point.x * navigatorGeometry.scale + navigatorGeometry.x,
          cy: point.y * navigatorGeometry.scale + navigatorGeometry.y,
          r: node.id === selected ? 2.8 : 1.5, fill: point.color,
          opacity: node.id === selected ? 1 : .7
        }));
      });
      updateNavigatorCamera();
    }
    function updateNavigatorCamera() {
      if (!navigatorGeometry) return;
      var camera = host.querySelector('#dm-mm-overview-camera');
      if (!camera) return;
      var rect = mindMapOverviewGeometry(sceneBounds, 160, 100, {
        panX: panX, panY: panY, scale: scale, width: viewportWidth, height: viewportHeight
      }).viewport;
      ['x','y','width','height'].forEach(function (key) { camera.setAttribute(key, String(rect[key])); });
    }
    function centerSelection() {
      var point = positions.get(selected) || positions.get(activeRoot.id);
      if (!point) return;
      scale = Math.max(.85, scale);
      panX = viewportWidth / 2 - point.x * scale;
      panY = (viewportHeight - 45) / 2 - point.y * scale;
      updateTransform();
    }
    function updateTransform() {
      world.setAttribute('transform', 'translate(' + panX + ' ' + panY + ') scale(' + scale + ')');
      var percent = scale * 100;
      zoomValue.textContent = (percent < 1 ? percent.toFixed(2) : percent < 10 ? percent.toFixed(1) : Math.round(percent)) + '%';
      updateNavigatorCamera();
    }
    function measureViewport() {
      viewportWidth = Math.max(1, stage.clientWidth); viewportHeight = Math.max(1, stage.clientHeight);
      svg.setAttribute('viewBox', '0 0 ' + viewportWidth + ' ' + viewportHeight);
      host.querySelector('#dm-mm-help').textContent = viewportWidth < 520
        ? 'Drag to pan · Pinch or +/− to zoom · Fit shows all branches'
        : 'Drag to pan · Ctrl/⌘ + scroll for detail · Double-click to focus · Click navigator to move';
    }
    function fit(readable) {
      measureViewport();
      scale = Math.max(Number.EPSILON, Math.min(1.15, Math.max(1, viewportWidth - 50) / sceneBounds.width, Math.max(1, viewportHeight - 100) / sceneBounds.height));
      panX = viewportWidth / 2 - (sceneBounds.x + sceneBounds.width / 2) * scale;
      panY = (viewportHeight - 45) / 2 - (sceneBounds.y + sceneBounds.height / 2) * scale;
      if (readable === true && viewportWidth < 520 && scale < .85) {
        var point = positions.get(selected) || positions.get(activeRoot.id);
        scale = .85; panX = viewportWidth / 2 - point.x * scale; panY = (viewportHeight - 45) / 2 - point.y * scale;
      }
      updateTransform();
    }
    function zoom(factor, x, y) {
      var minScale = Math.min(.001, Math.max(Number.EPSILON, Math.min(viewportWidth / sceneBounds.width, viewportHeight / sceneBounds.height) / 4));
      var next = Math.max(minScale, Math.min(3, scale * factor));
      panX = x - (x - panX) * next / scale; panY = y - (y - panY) * next / scale;
      scale = next; updateTransform(); semanticZoom(factor);
    }
    function focusNode(id, focusKeyboard, center) {
      if (!nodes.has(id)) return;
      selected = id;
      var ancestor = id === activeRoot.id ? null : parentById.get(id), changed = false;
      while (ancestor) { if (collapsed.delete(ancestor)) changed = true; if (ancestor === activeRoot.id) break; ancestor = parentById.get(ancestor); }
      if (changed) draw();
      world.querySelectorAll('[data-mm-node]').forEach(function (node) {
        var active = node.getAttribute('data-mm-node') === id;
        node.setAttribute('aria-selected', String(active)); node.setAttribute('tabindex', active ? '0' : '-1');
        if (active && focusKeyboard) node.focus({ preventScroll: true });
      });
      if (center && positions.has(id)) {
        var point = positions.get(id);
        scale = Math.max(.85, scale); panX = viewportWidth / 2 - point.x * scale; panY = (viewportHeight - 50) / 2 - point.y * scale; updateTransform();
      }
      highlightDependencies(); updateNavigation(); refreshNavigator(); inspect(nodes.get(id));
    }
    function toggleNode(id) {
      var node = nodes.get(id); if (!node || !node.children.length) return;
      selected = id;
      manualBranches.add(id); if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
      draw(); focusNode(id, true, false); announce(node.label + (collapsed.has(id) ? ' collapsed.' : ' expanded.'));
    }

    function button(text, action, className) {
      var item = element('button', className || '', text); item.type = 'button'; item.addEventListener('click', action); return item;
    }
    function addHeading(parent, text) { parent.appendChild(element('h4', '', text)); }
    function sourceLink(path, line, text) {
      var link = element('a', '', text || path);
      var href = hrefs.get(path);
      if (typeof href !== 'string' || href.indexOf('../') !== 0) { link.textContent = text || path; return link; }
      link.setAttribute('href', href + (Number.isSafeInteger(line) && line > 0 ? '#L' + line : ''));
      return link;
    }
    function openDocumentation(path) {
      var heading = Array.from(document.querySelectorAll('h1[data-documint-file-path],h2[data-documint-file-path],h3[data-documint-file-path]')).find(function (item) { return item.getAttribute('data-documint-file-path') === path; });
      if (!heading) return false;
      if (fullscreenState) setFullscreen(false);
      if (heading.id) {
        var tocLink = Array.from(document.querySelectorAll('#tocNav a[href]')).find(function (link) { return link.getAttribute('href') === '#' + heading.id; });
        if (tocLink) tocLink.click(); else { location.hash = heading.id; heading.scrollIntoView({ block: 'start' }); }
      } else heading.scrollIntoView({ block: 'start' });
      heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true });
      return true;
    }
    function referenceList(parent, sources) {
      var unique = [], seen = new Set();
      sources.forEach(function (source) {
        var key = source.path + '\0' + (source.symbol || '') + '\0' + (source.line || '');
        if (files.has(source.path) && !seen.has(key)) { seen.add(key); unique.push(source); }
      });
      var list = element('ul', 'dm-mm-source-list');
      function append(items, target) {
        items.forEach(function (source) {
          var row = element('li');
          row.appendChild(button(source.path + (source.symbol ? ' · ' + source.symbol : '') + (source.line ? ':' + source.line : ''), function () { showFile(source.path, source); }));
          target.appendChild(row);
        });
      }
      append(unique.slice(0, 8), list); parent.appendChild(list);
      if (unique.length > 8) {
        var cursor = 8;
        var more = button('Show more references (' + (unique.length - cursor) + ' remaining)', function () {
          var next = Math.min(cursor + 24, unique.length);
          append(unique.slice(cursor, next), list); cursor = next;
          if (cursor === unique.length) {
            more.disabled = true; more.textContent = 'All references shown';
          } else more.textContent = 'Show more references (' + (unique.length - cursor) + ' remaining)';
        }, 'dm-mm-more-references');
        parent.appendChild(more);
      }
    }
    function inspect(node) {
      details.replaceChildren();
      var sources = references.get(node.id) || node.sources;
      details.appendChild(element('span', 'dm-mm-badge', node.provenance === 'ai' ? 'AI interpretation' : 'Source evidence'));
      details.appendChild(element('h3', '', node.label));
      if (node.description) details.appendChild(element('p', '', node.description));
      else if (node.kind === 'file') details.appendChild(element('p', '', 'No source description is available for this file.'));
      else details.appendChild(element('p', '', node.provenance === 'ai' ? 'Concept grouped by the selected model. Inspect its source references below.' : 'A structural branch from the analyzed project. Select a branch or source file to explore its evidence.'));
      if (node.id !== activeRoot.id) details.appendChild(button('Focus on this node', function () { focusView(node.id); }));
      var metrics = element('div', 'dm-mm-metrics');
      metrics.appendChild(element('span', '', plural(node.children.length, 'branch')));
      metrics.appendChild(element('span', '', plural(new Set(sources.map(function (source) { return source.path; })).size, 'source file')));
      details.appendChild(metrics);
      if (node.children.length) details.appendChild(button(collapsed.has(node.id) ? 'Expand this branch' : 'Collapse this branch', function () { toggleNode(node.id); }));
      if (sources.length) { addHeading(details, 'Source references'); referenceList(details, sources); }
      var fileCard = element('div', 'dm-mm-file-card'); fileCard.id = 'dm-mm-file-card'; details.appendChild(fileCard);
      if (node.sources.length === 1 && files.has(node.sources[0].path)) showFile(node.sources[0].path, node.sources[0], false);
    }
    function showFile(path, reference, scroll) {
      var file = files.get(path), card = details.querySelector('#dm-mm-file-card'); if (!file || !card) return;
      card.replaceChildren();
      card.appendChild(element('span', 'dm-mm-badge', 'Verified source file'));
      if (file.displayName && file.displayName !== path.split('/').pop()) card.appendChild(element('strong', 'dm-mm-file-title', file.displayName));
      var fileHeading = element('p', 'dm-mm-file-path', path); fileHeading.setAttribute('tabindex', '-1'); card.appendChild(fileHeading);
      card.appendChild(button('Focus file in map', function () { focusSource(path, reference); }));
      var meta = element('div', 'dm-mm-metrics');
      meta.appendChild(element('span', '', file.language)); meta.appendChild(element('span', '', plural(file.lineCount, 'line')));
      if (file.entryPoint) meta.appendChild(element('span', '', 'Entry point')); card.appendChild(meta);
      if (file.description) {
        card.appendChild(element('p', '', file.description.text));
        card.appendChild(element('p', '', 'Description: ' + file.description.source));
      }
      var linkRow = element('p'); linkRow.appendChild(sourceLink(path, reference && reference.line, reference && reference.line ? 'Open source at line ' + reference.line : 'Open source file')); card.appendChild(linkRow);
      if (Array.from(document.querySelectorAll('[data-documint-file-path]')).some(function (node) { return /^H[1-6]$/.test(node.tagName) && node.getAttribute('data-documint-file-path') === path; })) {
        card.appendChild(button('Read file documentation', function () { openDocumentation(path); }));
      }
      if (file.symbols.length) {
        addHeading(card, 'Detected symbols');
        function symbolRows(symbols) {
          var list = element('ul', 'dm-mm-symbols');
          symbols.forEach(function (symbol) {
            var row = element('li'); row.appendChild(sourceLink(path, symbol.line, symbol.name + ':' + symbol.line));
            row.appendChild(document.createTextNode(' · ' + symbol.kind + (symbol.exported ? ' · exported' : ''))); list.appendChild(row);
          }); return list;
        }
        card.appendChild(symbolRows(file.symbols.slice(0, 8)));
        if (file.symbols.length > 8) { var more = element('details'); more.appendChild(element('summary', '', 'Show ' + (file.symbols.length - 8) + ' more symbols')); more.appendChild(symbolRows(file.symbols.slice(8))); card.appendChild(more); }
      }
      [['Uses', file.uses], ['Used by', file.usedBy]].forEach(function (pair) {
        var paths = pair[1].filter(function (target) { return files.has(target); });
        if (!paths.length) return; addHeading(card, pair[0] + ' · ' + paths.length);
        referenceList(card, paths.map(function (target) { return { path: target }; }));
      });
      if (scroll !== false) { card.scrollIntoView({ block: 'nearest' }); fileHeading.focus({ preventScroll: true }); }
    }

    function updateSearchControls() {
      searchCount.textContent = !query ? '' : matchIds.length ? (matchIndex + 1) + '/' + matchIds.length : '0';
      host.querySelector('[data-mm-action="previous"]').disabled = !matchIds.length;
      host.querySelector('[data-mm-action="next"]').disabled = !matchIds.length;
    }
    function searchMap() {
      if (focusHistory.length && search.value.trim()) backFocus(true);
      query = search.value.trim().toLocaleLowerCase(); matchIds = []; matchIndex = -1; offMapMatches.clear();
      if (query) {
        var terms = query.split(/\s+/).filter(Boolean);
        allNodes.forEach(function (node) {
          var parts = [node.label, node.description || ''];
          (references.get(node.id) || node.sources).forEach(function (source) {
            parts.push(source.path, source.symbol || '');
            var file = files.get(source.path); if (file) { parts.push(file.displayName || '', file.description ? file.description.text : ''); file.symbols.forEach(function (symbol) { parts.push(symbol.name); }); }
          });
          var text = parts.join(' ').toLocaleLowerCase();
          if (terms.every(function (term) { return text.indexOf(term) !== -1; })) matchIds.push(node.id);
        });
        // Specific branches/files precede project/group containers containing the same references.
        matchIds.sort(function (a, b) { return depthById.get(b) - depthById.get(a) || allNodes.indexOf(nodes.get(a)) - allNodes.indexOf(nodes.get(b)); });
        var mappedPaths = new Set((references.get(currentTree.root.id) || []).map(function (source) { return source.path; }));
        data.files.forEach(function (file) {
          if (mappedPaths.has(file.path)) return;
          var text = [file.path, file.displayName || '', file.description ? file.description.text : '', file.symbols.map(function (symbol) { return symbol.name; }).join(' ')].join(' ').toLocaleLowerCase();
          if (terms.every(function (term) { return text.indexOf(term) !== -1; })) {
            var id = 'dm-source:' + file.path; offMapMatches.set(id, file.path); matchIds.push(id);
          }
        });
      }
      draw();
      if (matchIds.length) goToMatch(1);
      else { updateSearchControls(); if (query) announce('No matching map nodes. Try a file name or symbol.'); }
    }
    function goToMatch(delta) {
      if (!matchIds.length) return;
      if (focusHistory.length) backFocus(true);
      matchIndex = (matchIndex + delta + matchIds.length) % matchIds.length;
      var id = matchIds[matchIndex], label;
      if (offMapMatches.has(id)) {
        var path = offMapMatches.get(id); inspect(nodes.get(selected)); showFile(path, null, false);
        details.insertBefore(element('p', '', 'This source file is outside the current map view. Its verified evidence is available below.'), details.firstChild);
        label = path;
      } else { focusNode(id, false, true); label = nodes.get(id).label; }
      updateSearchControls();
      announce('Match ' + (matchIndex + 1) + ' of ' + matchIds.length + ': ' + label);
    }

    function setFullscreen(open) {
      if (open === !!fullscreenState) return;
      var control = host.querySelector('[data-mm-action="fullscreen"]');
      if (open) {
        var marker = document.createComment('mind-map-position'); host.parentNode.insertBefore(marker, host);
        fullscreenState = { marker: marker, active: document.activeElement, overflow: document.body.style.overflow, background: [], role: host.getAttribute('role') };
        document.body.appendChild(host);
        Array.from(document.body.children).forEach(function (child) { if (child !== host && !child.matches('script,style')) { fullscreenState.background.push([child, child.inert]); child.inert = true; } });
        document.body.style.overflow = 'hidden'; host.classList.add('dm-mm-fullscreen'); host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true');
        control.textContent = 'Exit fullscreen'; control.setAttribute('aria-pressed', 'true'); control.focus();
      } else {
        var saved = fullscreenState; fullscreenState = null;
        saved.background.forEach(function (entry) { entry[0].inert = entry[1]; }); document.body.style.overflow = saved.overflow;
        host.classList.remove('dm-mm-fullscreen'); host.removeAttribute('aria-modal');
        if (saved.role) host.setAttribute('role', saved.role); else host.removeAttribute('role');
        saved.marker.parentNode.replaceChild(host, saved.marker);
        control.textContent = 'Fullscreen'; control.setAttribute('aria-pressed', 'false');
        if (saved.active && saved.active.isConnected) saved.active.focus({ preventScroll: true });
      }
      requestAnimationFrame(function () { fit(true); });
    }
    function focusableControls() {
      return Array.from(host.querySelectorAll('button:not(:disabled), input, a[href], summary, [tabindex="0"]')).filter(function (item) { return item.getClientRects().length > 0; });
    }

    function exportSvg() {
      if (typeof world.getAnimations === 'function') world.getAnimations({ subtree: true }).forEach(function (animation) { animation.cancel(); });
      var margin = 30, header = 65, width = Math.max(760, Math.ceil(sceneBounds.width + margin * 2)), height = Math.ceil(sceneBounds.height + margin * 2 + header);
      var clone = world.cloneNode(true); clone.removeAttribute('transform');
      var originalElements = world.querySelectorAll('*'), clonedElements = clone.querySelectorAll('*');
      var attributes = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight', 'opacity'];
      clonedElements.forEach(function (item, index) {
        var style = getComputedStyle(originalElements[index]);
        attributes.forEach(function (property) { var value = style.getPropertyValue(property); if (value) item.setAttribute(property, value); });
        ['class', 'tabindex', 'role', 'aria-label', 'aria-level', 'aria-setsize', 'aria-posinset', 'aria-selected', 'aria-expanded', 'data-mm-node', 'data-mm-toggle'].forEach(function (attribute) { item.removeAttribute(attribute); });
      });
      clone.setAttribute('transform', 'translate(' + (margin - sceneBounds.x + (width - sceneBounds.width - margin * 2) / 2) + ' ' + (margin + header - sceneBounds.y) + ')');
      var colors = getComputedStyle(host), background = colors.getPropertyValue('--mm-paper').trim();
      // Resolve CSS variables to literal computed colors so the downloaded SVG is portable.
      background = getComputedStyle(stage).backgroundColor;
      var ink = colors.color;
      var output = vector('svg', { xmlns: NS, width: width, height: height, viewBox: '0 0 ' + width + ' ' + height, role: 'img' });
      output.appendChild(vector('title', {}, data.projectName + ' — ' + (mode === 'ai' ? 'AI concepts' : 'Source mind map')));
      output.appendChild(vector('rect', { width: width, height: height, fill: background }));
      var projectLabel = String(data.projectName), maxTitleCharacters = Math.max(20, Math.min(70, Math.floor((width - margin * 2) / 19) - 12));
      if (Array.from(projectLabel).length > maxTitleCharacters) projectLabel = Array.from(projectLabel).slice(0, maxTitleCharacters - 1).join('') + '…';
      output.appendChild(vector('text', { x: margin, y: margin + 17, fill: ink, 'font-family': 'system-ui, sans-serif', 'font-size': 19, 'font-weight': 700 }, projectLabel + ' · Mind map'));
      output.appendChild(vector('text', { x: margin, y: margin + 39, fill: ink, 'font-family': 'system-ui, sans-serif', 'font-size': 11, opacity: .75 }, (mode === 'ai' ? 'AI interpretation · source references checked' : 'Source structure · generated locally') + ' · ' + plural(visibleNodes.length, 'visible node') + ' · ' + currentTree.mappedFileCount + '/' + data.files.length + ' files mapped'));
      output.appendChild(clone);
      return { text: new XMLSerializer().serializeToString(output), width: width, height: height };
    }
    function download(blob, extension) {
      var url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = (String(data.projectName).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'project') + '-mind-map-' + mode + '.' + extension;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
    async function exportImage(kind) {
      if (exportBusy) return; exportBusy = true;
      var controls = host.querySelectorAll('[data-mm-action="svg"], [data-mm-action="png"]'); controls.forEach(function (button) { button.disabled = true; });
      var imageUrl;
      try {
        var snapshot = exportSvg(), blob = new Blob([snapshot.text], { type: 'image/svg+xml;charset=utf-8' });
        if (kind === 'svg') { download(blob, 'svg'); announce('SVG downloaded with the visible branches.'); return; }
        announce('Preparing PNG…');
        var pixelScale = Math.min(2, 8192 / snapshot.width, 8192 / snapshot.height, Math.sqrt(16000000 / (snapshot.width * snapshot.height)));
        var canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.floor(snapshot.width * pixelScale)); canvas.height = Math.max(1, Math.floor(snapshot.height * pixelScale));
        imageUrl = URL.createObjectURL(blob);
        var image = new Image();
        await new Promise(function (resolve, reject) { image.onload = resolve; image.onerror = function () { reject(new Error('Could not render the map image')); }; image.src = imageUrl; });
        var context = canvas.getContext('2d'); if (!context) throw new Error('Canvas is unavailable');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        var png = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
        if (!png) throw new Error('Could not encode the map image');
        download(png, 'png'); announce('PNG downloaded · ' + canvas.width + ' × ' + canvas.height + ' pixels.');
      } catch (error) { announce('Export could not complete. Try SVG or a smaller expanded view.'); }
      finally { if (imageUrl) URL.revokeObjectURL(imageUrl); exportBusy = false; controls.forEach(function (button) { button.disabled = false; }); }
    }

    host.querySelectorAll('[data-mm-layout]').forEach(function (control) { control.addEventListener('click', function () {
      layoutMode = control.getAttribute('data-mm-layout') === 'tree' ? 'tree' : 'radial';
      previousVisible.clear(); draw(); fit(); focusNode(selected, false, false); announce(layoutMode === 'radial' ? 'Radial layout.' : 'Tree layout.');
    }); });
    host.querySelectorAll('[data-mm-view]').forEach(function (control) { control.addEventListener('click', function () { selectMode(control.getAttribute('data-mm-view')); }); });
    host.querySelectorAll('[data-mm-action]').forEach(function (control) {
      control.addEventListener('click', function () {
        var action = control.getAttribute('data-mm-action');
        if (action === 'zoom-in' || action === 'zoom-out') zoom(action === 'zoom-in' ? 1.25 : .8, viewportWidth / 2, viewportHeight / 2);
        else if (action === 'fit') fit();
        else if (action === 'recenter') centerSelection();
        else if (action === 'expand' || action === 'collapse') {
          manualBranches.clear(); semanticLevel = 1; zoomIntent = 1; collapsed.clear(); if (action === 'collapse') walkTree(activeRoot, function (node) { if (node.id !== activeRoot.id && node.children.length) collapsed.add(node.id); });
          selected = activeRoot.id; draw(); fit(); inspect(nodes.get(selected)); announce(action === 'expand' ? 'All branches expanded.' : 'Overview restored.');
        } else if (action === 'dependencies') { dependencyMode = !dependencyMode; highlightDependencies(); updateNavigation(); announce(dependencyMode ? 'Dependency isolation enabled. Select a file or branch.' : 'Dependency isolation disabled.'); }
        else if (action === 'focus') focusView(selected);
        else if (action === 'back' || action === 'home') backFocus(action === 'home');
        else if (action === 'fullscreen') setFullscreen(!fullscreenState);
        else if (action === 'next' || action === 'previous') goToMatch(action === 'next' ? 1 : -1);
        else if (action === 'svg' || action === 'png') exportImage(action);
      });
    });
    host.querySelector('#dm-mm-depth').addEventListener('change', function (event) {
      setDetailLevel(Number(event.target.value), true);
    });
    host.querySelector('#dm-mm-overview').addEventListener('click', function (event) {
      if (!navigatorGeometry) return;
      var matrix = event.currentTarget.getScreenCTM();
      if (!matrix) return;
      var point = event.currentTarget.createSVGPoint();
      point.x = event.clientX; point.y = event.clientY;
      point = point.matrixTransform(matrix.inverse());
      var x = (point.x - navigatorGeometry.x) / navigatorGeometry.scale;
      var y = (point.y - navigatorGeometry.y) / navigatorGeometry.scale;
      x = Math.max(sceneBounds.x, Math.min(sceneBounds.x + sceneBounds.width, x));
      y = Math.max(sceneBounds.y, Math.min(sceneBounds.y + sceneBounds.height, y));
      panX = viewportWidth / 2 - x * scale;
      panY = (viewportHeight - 45) / 2 - y * scale;
      updateTransform();
    });
    search.addEventListener('input', function () { clearTimeout(searchTimer); searchTimer = setTimeout(searchMap, 100); });
    search.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); clearTimeout(searchTimer); if (search.value.trim().toLocaleLowerCase() !== query) searchMap(); else goToMatch(event.shiftKey ? -1 : 1); }
      if (event.key === 'Escape' && search.value) { event.preventDefault(); event.stopPropagation(); search.value = ''; clearTimeout(searchTimer); searchMap(); }
    });
    svg.addEventListener('click', function (event) {
      if (suppressClick) return;
      var toggle = event.target.closest('[data-mm-toggle]'); if (toggle) { toggleNode(toggle.getAttribute('data-mm-toggle')); return; }
      var node = event.target.closest('[data-mm-node]'); if (node) focusNode(node.getAttribute('data-mm-node'), true, false);
    });
    svg.addEventListener('dblclick', function (event) { var node = event.target.closest('[data-mm-node]'); if (node && !event.target.closest('[data-mm-toggle]')) { event.preventDefault(); focusView(node.getAttribute('data-mm-node')); } });
    svg.addEventListener('wheel', function (event) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault(); var rect = svg.getBoundingClientRect(); zoom(Math.exp(-event.deltaY * .003), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
    svg.addEventListener('pointerdown', function (event) {
      if (event.button !== 0) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY }); svg.setPointerCapture(event.pointerId);
      suppressClick = false;
      var hitNode = event.target.closest('[data-mm-node]'), hitToggle = event.target.closest('[data-mm-toggle]');
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: panX, panY: panY, nodeId: hitNode && hitNode.getAttribute('data-mm-node'), toggle: !!hitToggle };
      if (pointers.size === 2) {
        var points = Array.from(pointers.values()); pinch = { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) }; pointer = null;
      }
    });
    svg.addEventListener('pointermove', function (event) {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && pointers.size === 2) {
        var points = Array.from(pointers.values()), distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), rect = svg.getBoundingClientRect();
        if (pinch.distance > 0) zoom(distance / pinch.distance, (points[0].x + points[1].x) / 2 - rect.left, (points[0].y + points[1].y) / 2 - rect.top);
        pinch.distance = distance; suppressClick = true; return;
      }
      if (!pointer || pointer.id !== event.pointerId) return;
      var dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) { suppressClick = true; svg.classList.add('dm-mm-dragging'); panX = pointer.panX + dx; panY = pointer.panY + dy; updateTransform(); }
    });
    function releasePointer(event) {
      if (event.type === 'pointerup' && pointer && pointer.id === event.pointerId && pointer.nodeId && !suppressClick) {
        if (pointer.toggle) toggleNode(pointer.nodeId); else focusNode(pointer.nodeId, true, false);
        suppressClick = true;
      }
      pointers.delete(event.pointerId); pinch = null; pointer = null; svg.classList.remove('dm-mm-dragging');
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (pointers.size === 1) { var remaining = Array.from(pointers.entries())[0]; pointer = { id: remaining[0], x: remaining[1].x, y: remaining[1].y, panX: panX, panY: panY }; }
      setTimeout(function () { suppressClick = false; }, 0);
      if (!pointers.size && (stage.clientWidth !== viewportWidth || stage.clientHeight !== viewportHeight)) resizeMap();
    }
    svg.addEventListener('pointerup', releasePointer); svg.addEventListener('pointercancel', releasePointer);
    host.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && fullscreenState) { event.preventDefault(); event.stopPropagation(); setFullscreen(false); return; }
      if (event.key === 'Tab' && fullscreenState) {
        var controls = focusableControls(), first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
      if (event.target.closest('input,textarea,select')) { event.stopPropagation(); return; }
      var focused = event.target.closest('[data-mm-node]');
      if (focused) {
        var id = focused.getAttribute('data-mm-node'), node = nodes.get(id), index = visibleNodes.indexOf(node), target;
        if (event.key === 'ArrowDown') target = visibleNodes[Math.min(visibleNodes.length - 1, index + 1)];
        if (event.key === 'ArrowUp') target = visibleNodes[Math.max(0, index - 1)];
        if (event.key === 'Home') target = visibleNodes[0];
        if (event.key === 'End') target = visibleNodes[visibleNodes.length - 1];
        if (event.key === 'ArrowRight') { if (node.children.length && collapsed.has(id)) toggleNode(id); else target = children(node)[0]; }
        if (event.key === 'ArrowLeft') { if (node.children.length && !collapsed.has(id)) toggleNode(id); else if (id !== activeRoot.id) target = nodes.get(parentById.get(id)); }
        if (event.key === 'Enter') { if (event.shiftKey) focusView(id); else inspect(node); }
        if (event.key === ' ') toggleNode(id);
        if (target) focusNode(target.id, true, true);
        if (['ArrowDown','ArrowUp','Home','End','ArrowRight','ArrowLeft','Enter',' '].indexOf(event.key) >= 0) event.preventDefault();
      }
      if (event.key === 'Escape' && focusHistory.length) { event.preventDefault(); backFocus(false); }
      if (event.key === '/' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); search.focus(); }
      // Keep the map's arrows, search and letter keys away from the surrounding reader's shortcuts.
      if (event.key !== 'Tab' && !((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) event.stopPropagation();
    });
    var resizeFrame;
    function resizeMap() {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(function () {
        var oldWidth = viewportWidth, oldHeight = viewportHeight;
        var width = Math.max(1, stage.clientWidth), height = Math.max(1, stage.clientHeight);
        if (width === oldWidth && height === oldHeight) return;
        if (pointers.size) return;
        fit(true);
      });
    }
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resizeMap).observe(stage);
    else window.addEventListener('resize', resizeMap);
    selectMode(mode); host.classList.add('dm-mm-ready'); host.setAttribute('data-mm-ready', 'true'); document.body.classList.add('dm-has-mindmap');
  } catch (error) {
    if (status) status.textContent = 'Interactive map is unavailable. Source links remain available below.';
  }
})();
`;
