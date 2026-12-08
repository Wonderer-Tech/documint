/** Styles are scoped so the map can coexist with either documentation surface. */
export const HTML_MIND_MAP_STYLES = String.raw`
  .dm-mindmap {
    --mm-paper: var(--bg-secondary, #fff);
    --mm-ink: var(--text-primary, #24303a);
    --mm-muted: var(--text-secondary, #5e6b74);
    --mm-line: var(--border, #c9d4cf);
    --mm-accent: var(--accent, #1e8c6e);
    --mm-soft: var(--bg-tertiary, #e8efec);
    --mm-dot: color-mix(in srgb, var(--mm-muted) 19%, transparent);
    color: var(--mm-ink); background: var(--mm-paper); border: 1px solid var(--mm-line);
    border-radius: 22px; margin: 32px 0; overflow: hidden; scroll-margin-top: 100px;
    box-shadow: 0 10px 30px color-mix(in srgb, #0b3128 5%, transparent);
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  .dm-mindmap *, .dm-mindmap *::before, .dm-mindmap *::after { box-sizing: border-box; }
  .dm-mindmap .dm-mm-heading { display: flex; justify-content: space-between; align-items: center; gap: 20px; padding: 25px 26px 12px; }
  .dm-mindmap .dm-mm-eyebrow { color: var(--mm-accent); font-size: 10px; font-weight: 750; letter-spacing: .12em; text-transform: uppercase; margin: 0 0 5px; }
  .dm-mindmap h2#dm-mm-title { margin: 0; padding: 0; border: 0; font-size: 25px; font-weight: 700; line-height: 1.3; color: var(--mm-ink); letter-spacing: -.04em; }
  .dm-mindmap .dm-mm-subtitle { margin: 5px 0 0; color: var(--mm-muted); font-size: 12px; }
  .dm-mindmap button, .dm-mindmap input { font: inherit; }
  .dm-mindmap button { border: 1px solid var(--mm-line); border-radius: 8px; background: var(--mm-paper); color: var(--mm-ink); padding: 7px 10px; min-height: 34px; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background-color .16s ease, border-color .16s ease; }
  .dm-mindmap button:hover:not(:disabled) { border-color: var(--mm-accent); background: color-mix(in srgb, var(--mm-accent) 7%, var(--mm-paper)); }
  .dm-mindmap button:disabled { opacity: .4; cursor: default; }
  .dm-mindmap :focus-visible { outline: 3px solid var(--mm-accent); outline-offset: 3px; }
  .dm-mm-views { display: flex; gap: 3px; background: var(--mm-soft); padding: 4px; border: 1px solid var(--mm-line); border-radius: 12px; }
  .dm-mindmap .dm-mm-views button { border-color: transparent; background: transparent; }
  .dm-mindmap .dm-mm-views button[aria-pressed="true"] { background: var(--mm-paper); border-color: var(--mm-line); color: var(--mm-accent); box-shadow: 0 2px 4px #00000008; }
  .dm-mindmap .dm-mm-provenance { margin: 0; padding: 0 26px 17px; font-size: 11px; color: var(--mm-muted); line-height: 1.65; }
  .dm-mindmap .dm-mm-notice { margin: 0 26px 15px; padding: 9px 12px; background: var(--mm-soft); border-radius: 8px; color: var(--mm-muted); font-size: 11px; line-height: 1.6; overflow-wrap: anywhere; }
  .dm-mm-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 16px; background: color-mix(in srgb, var(--mm-soft) 35%, var(--mm-paper)); border-top: 1px solid var(--mm-line); border-bottom: 1px solid var(--mm-line); }
  .dm-mm-search-wrap { display: flex; align-items: center; gap: 4px; flex: 1 1 235px; min-width: 0; }
  .dm-mindmap #dm-mm-search { background: var(--mm-paper); color: var(--mm-ink); width: 100%; min-width: 80px; height: 34px; padding: 7px 10px; border: 1px solid var(--mm-line); border-radius: 8px; font-size: 11px; outline-offset: 1px; }
  .dm-mindmap #dm-mm-search::placeholder { color: var(--mm-muted); opacity: .9; }
  .dm-mm-search-count { min-width: 34px; white-space: nowrap; font-size: 10px; font-variant-numeric: tabular-nums; color: var(--mm-muted); text-align: center; }
  .dm-mm-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
  .dm-mm-workspace { display: grid; grid-template-columns: minmax(0, 1fr) 280px; min-width: 0; }
  .dm-mm-canvas-wrap { position: relative; min-width: 0; overflow: hidden; height: clamp(560px, 72vh, 740px); background-color: var(--mm-paper); background-image: radial-gradient(var(--mm-dot) .8px, transparent .8px); background-size: 18px 18px; }
  .dm-mm-canvas { display: block; width: 100%; height: 100%; min-height: 260px; touch-action: none; user-select: none; cursor: grab; }
  .dm-mm-canvas.dm-mm-dragging { cursor: grabbing; }
  .dm-mm-canvas .dm-mm-node { cursor: pointer; outline: none; }
  .dm-mm-node .dm-mm-node-body { fill: var(--mm-paper); stroke-width: 1.3; }
  .dm-mm-node .dm-mm-node-label { fill: var(--mm-ink); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 12px; font-weight: 600; }
  .dm-mm-node .dm-mm-node-meta { fill: var(--mm-muted); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 9px; }
  .dm-mm-node.dm-mm-root .dm-mm-node-body { fill: var(--mm-soft); stroke-width: 2; }
  .dm-mm-node.dm-mm-root .dm-mm-node-label { font-weight: 750; }
  .dm-mm-node[aria-selected="true"] .dm-mm-node-body { stroke-width: 2.6; }
  .dm-mm-node:focus-visible .dm-mm-node-body { stroke: var(--mm-accent); stroke-width: 3.5; }
  .dm-mm-node.dm-mm-match .dm-mm-node-body { fill: color-mix(in srgb, var(--mm-accent) 13%, var(--mm-paper)); stroke-width: 2; }
  .dm-mm-node .dm-mm-toggle-body { fill: var(--mm-paper); stroke-width: 1.2; }
  .dm-mm-node .dm-mm-toggle-label { fill: var(--mm-ink); font-family: system-ui, sans-serif; font-size: 13px; font-weight: 650; }
  .dm-mm-edge { fill: none; stroke-width: 1.6; opacity: .65; }
  .dm-mm-zoom { display: flex; align-items: center; gap: 3px; position: absolute; bottom: 38px; left: 15px; border: 1px solid var(--mm-line); background: var(--mm-paper); border-radius: 10px; padding: 4px; box-shadow: 0 3px 10px #00000008; }
  .dm-mindmap .dm-mm-zoom button { border: 0; padding: 3px 10px; min-height: 29px; }
  .dm-mm-zoom span { min-width: 38px; text-align: center; font-size: 10px; font-variant-numeric: tabular-nums; color: var(--mm-muted); }
  .dm-mindmap .dm-mm-canvas-hint { position: absolute; bottom: 10px; left: 15px; right: 12px; color: var(--mm-muted); font-size: 9px; margin: 0; pointer-events: none; }
  .dm-mm-inspector { padding: 22px 19px; border-left: 1px solid var(--mm-line); min-width: 0; height: clamp(560px, 72vh, 740px); overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
  .dm-mm-inspector h3 { font-size: 16px; line-height: 1.45; margin: 10px 0 8px; color: var(--mm-ink); letter-spacing: -.02em; overflow-wrap: anywhere; border: 0; padding: 0; }
  .dm-mm-inspector h4 { font-size: 10px; color: var(--mm-muted); letter-spacing: .06em; text-transform: uppercase; margin: 20px 0 9px; padding: 0; border: 0; }
  .dm-mm-inspector p { font-size: 11px; line-height: 1.75; color: var(--mm-muted); margin: 8px 0; overflow-wrap: anywhere; }
  .dm-mm-badge { display: inline-block; border: 1px solid var(--mm-line); border-radius: 6px; padding: 3px 6px; font-size: 9px; font-weight: 650; color: var(--mm-accent); background: color-mix(in srgb, var(--mm-accent) 6%, transparent); }
  .dm-mm-metrics { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
  .dm-mm-metrics span { font-size: 10px; color: var(--mm-muted); background: var(--mm-soft); border-radius: 5px; padding: 4px 7px; }
  .dm-mm-inspector .dm-mm-source-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }
  .dm-mindmap .dm-mm-source-list button { display: block; width: 100%; min-width: 0; white-space: normal; overflow-wrap: anywhere; text-align: left; font-weight: 500; font-size: 10px; line-height: 1.6; }
  .dm-mm-inspector a { color: var(--mm-accent); text-decoration: none; overflow-wrap: anywhere; }
  .dm-mm-inspector a:hover { text-decoration: underline; }
  .dm-mm-inspector .dm-mm-file-card { border-top: 1px solid var(--mm-line); margin-top: 16px; padding-top: 13px; }
  .dm-mm-inspector .dm-mm-file-path { font-family: ui-monospace, "Cascadia Code", monospace; font-size: 10px; color: var(--mm-ink); overflow-wrap: anywhere; margin: 7px 0; }
  .dm-mm-inspector .dm-mm-symbols { list-style: none; padding: 0; margin: 0; }
  .dm-mm-symbols li { font-size: 10px; color: var(--mm-muted); margin: 6px 0; overflow-wrap: anywhere; }
  .dm-mm-symbols code { font-size: inherit; font-family: ui-monospace, monospace; background: none; padding: 0; }
  .dm-mm-inspector details { font-size: 11px; margin-top: 8px; }
  .dm-mm-inspector summary { cursor: pointer; color: var(--mm-muted); font-size: 10px; }
  .dm-mm-footer { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; border-top: 1px solid var(--mm-line); padding: 11px 18px; color: var(--mm-muted); font-size: 10px; line-height: 1.5; }
  .dm-mm-footer #dm-mm-status { color: var(--mm-accent); }
  .dm-mm-footer > span { min-width: 0; overflow-wrap: anywhere; }
  .dm-mindmap .dm-mm-fallback { padding: 12px 18px; font-size: 11px; border-top: 1px solid var(--mm-line); }
  .dm-mm-fallback summary { cursor: pointer; color: var(--mm-muted); }
  .dm-mm-fallback a { color: var(--mm-accent); }
  .dm-mm-ready > .dm-mm-fallback { display: none; }
  .dm-mm-sr { position: absolute !important; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
  .dm-mindmap.dm-mm-fullscreen { position: fixed; inset: 12px; z-index: 10000; margin: 0; display: flex; flex-direction: column; box-shadow: 0 0 0 24px var(--mm-paper); max-height: none; }
  .dm-mm-fullscreen .dm-mm-workspace { flex: 1; min-height: 0; }
  .dm-mm-fullscreen .dm-mm-canvas-wrap, .dm-mm-fullscreen .dm-mm-inspector { height: 100%; min-height: 0; }
  .dm-mm-fullscreen .dm-mm-heading { padding-top: 16px; padding-bottom: 7px; }
  .dm-mm-fullscreen .dm-mm-provenance { padding-bottom: 10px; }

  .dm-mm-navigation { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 16px; border-bottom:1px solid var(--mm-line); color:var(--mm-muted); font-size:11px; }
  .dm-mm-navigation .dm-mm-actions { flex:1 1 260px; }
  #dm-mm-breadcrumb { overflow-wrap:anywhere; min-width:0; font-weight:600; }
  #dm-mm-detail-level { padding:4px 8px; border-radius:7px; background:var(--mm-soft); font-size:10px; }
  .dm-mm-layouts button[aria-pressed="true"] { color:var(--mm-accent); border-color:var(--mm-accent); background:color-mix(in srgb,var(--mm-accent) 8%,var(--mm-paper)); }
  .dm-mm-legend { display:flex; flex-wrap:wrap; gap:10px; padding:8px 16px; border-bottom:1px solid var(--mm-line); color:var(--mm-muted); font-size:10px; }
  .dm-mm-legend[hidden] { display:none; }
  .dm-mm-legend span::before { content:''; display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:4px; background:var(--key-color); }
  [data-mm-key="selected"] { --key-color:#389e82; }
  [data-mm-key="uses"] { --key-color:#4589d3; }
  [data-mm-key="used-by"] { --key-color:#c58639; }
  [data-mm-key="indirect"] { --key-color:#9570c9; }
  [data-mm-key="cycle"] { --key-color:#dc6262; }
  [data-mm-key="both"] { --key-color:#a46bb0; }
  .dm-mm-node[data-mm-relation]:not([data-mm-relation="context"]):not([data-mm-relation="unrelated"]) .dm-mm-node-body { stroke:var(--mm-relation); stroke-width:3; }
  .dm-mm-node[data-mm-relation="unrelated"] { opacity:.22; }
  .dm-mm-node[data-mm-relation="context"] { opacity:.72; }
  .dm-mm-node[data-mm-relation="selected"] .dm-mm-node-body { fill:color-mix(in srgb,#389e82 12%,var(--mm-paper)); }
  .dm-mm-relation-edge { fill:none; stroke-width:2.2; stroke-dasharray:6 4; opacity:.8; pointer-events:none; }
  .dm-mm-file-title { display:block; color:var(--mm-ink); font-size:12px; overflow-wrap:anywhere; }


  /* Quiet, theme-aware canvas and distinct visual levels; all content remains SVG. */
  .dm-mindmap { --mm-elevated: color-mix(in srgb,var(--mm-paper) 90%,var(--mm-accent) 10%); }
  .dm-mindmap .dm-mm-heading { background:linear-gradient(115deg,color-mix(in srgb,var(--mm-accent) 8%,var(--mm-paper)),var(--mm-paper) 70%); }
  .dm-mindmap h2#dm-mm-title { font-size:28px; font-weight:750; }
  .dm-mindmap .dm-mm-subtitle { line-height:1.55; }
  .dm-mm-toolbar { gap:10px; padding:12px 18px; }
  .dm-mm-control-label { font-size:9px; text-transform:uppercase; letter-spacing:.08em; font-weight:700; color:var(--mm-muted); padding:0 3px; }
  .dm-mm-layouts,.dm-mm-downloads { padding:3px; border:1px solid var(--mm-line); border-radius:11px; background:var(--mm-paper); }
  .dm-mindmap .dm-mm-layouts button,.dm-mindmap .dm-mm-downloads button { border-color:transparent; }
  .dm-mindmap .dm-mm-layouts button[aria-pressed="true"] { border-color:color-mix(in srgb,var(--mm-accent) 42%,var(--mm-line)); background:var(--mm-elevated); }
  .dm-mm-canvas-wrap { background-image:radial-gradient(var(--mm-dot) .65px,transparent .65px),radial-gradient(ellipse at center,color-mix(in srgb,var(--mm-accent) 5%,var(--mm-paper)),var(--mm-paper) 72%); background-size:22px 22px,100% 100%; }
  .dm-mm-ring { fill:none; stroke:var(--mm-line); stroke-width:1; stroke-dasharray:4 9; opacity:.62; pointer-events:none; }
  .dm-mm-node .dm-mm-node-body { fill:var(--mm-paper); stroke-width:1.4; }
  .dm-mm-node[data-mm-kind="project"] .dm-mm-node-body { fill:var(--mm-elevated); stroke-width:2.5; }
  .dm-mm-node[data-mm-kind="module"] .dm-mm-node-body,.dm-mm-node[data-mm-kind="group"] .dm-mm-node-body { fill:color-mix(in srgb,var(--mm-branch,var(--mm-accent)) 8%,var(--mm-paper)); }
  .dm-mm-node[data-mm-kind="concept"] .dm-mm-node-body { fill:color-mix(in srgb,var(--mm-branch,var(--mm-accent)) 5%,var(--mm-paper)); }
  .dm-mm-node .dm-mm-node-label { font-size:13px; font-weight:650; }
  .dm-mm-node.dm-mm-root .dm-mm-node-label { font-weight:800; }
  .dm-mm-node .dm-mm-node-meta { font-size:10px; }
  .dm-mm-node:hover .dm-mm-node-body { stroke-width:2.5; }
  .dm-mm-node[aria-selected="true"] .dm-mm-node-body { stroke-width:3; }
  .dm-mm-edge { stroke-width:1.8; stroke-linecap:round; opacity:.55; }
  .dm-mm-relation-edge { stroke-linecap:round; stroke-width:2.5; opacity:.92; }
  .dm-mm-zoom { border-radius:12px; padding:5px; box-shadow:0 4px 14px color-mix(in srgb,var(--mm-ink) 8%,transparent); }
  .dm-mm-zoom span { min-width:48px; }
  .dm-mm-inspector { background:color-mix(in srgb,var(--mm-soft) 18%,var(--mm-paper)); }
  .dm-mm-inspector h3 { font-size:18px; }
  .dm-mm-inspector p { font-size:12px; }
  .dm-mm-inspector h4 { font-size:10px; font-weight:750; }
  .dm-mm-metrics span { border:1px solid var(--mm-line); background:var(--mm-paper); border-radius:7px; }
  .dm-mm-inspector .dm-mm-file-card { background:var(--mm-paper); border:1px solid var(--mm-line); border-radius:12px; padding:13px; }
  .dm-mindmap .dm-mm-source-list button { font-size:11px; padding:8px 10px; }
  .dm-mm-node.dm-mm-match .dm-mm-node-body { fill:color-mix(in srgb,var(--mm-accent) 16%,var(--mm-paper)); stroke-width:2.4; }
  .dm-mm-node[data-mm-relation]:not([data-mm-relation="context"]):not([data-mm-relation="unrelated"]) .dm-mm-node-body { stroke:var(--mm-relation); stroke-width:3; }
  .dm-mm-node[data-mm-relation="unrelated"] { opacity:.22; }


  .dm-mm-depth-control { display:flex; align-items:center; gap:6px; font-weight:650; }
  .dm-mindmap #dm-mm-depth { font:inherit; font-size:11px; min-height:30px; padding:4px 8px; color:var(--mm-ink); background:var(--mm-paper); border:1px solid var(--mm-line); border-radius:8px; max-width:180px; }
  .dm-mm-overview { position:absolute; bottom:38px; right:15px; z-index:1; width:150px; padding:7px; display:grid; gap:4px; border:1px solid var(--mm-line); border-radius:11px; background:var(--mm-paper); box-shadow:0 4px 14px color-mix(in srgb,var(--mm-ink) 8%,transparent); }
  .dm-mm-overview > span { color:var(--mm-muted); font-size:9px; font-weight:750; letter-spacing:.08em; text-transform:uppercase; }
  #dm-mm-overview { display:block; width:100%; height:auto; cursor:crosshair; background:var(--mm-soft); border-radius:6px; }
  #dm-mm-overview-camera { fill:color-mix(in srgb,var(--mm-accent) 12%,transparent); stroke:var(--mm-accent); stroke-width:1.5; pointer-events:none; }
  .dm-mindmap .dm-mm-overview button { padding:3px 5px; min-height:24px; font-size:9px; }
  .dm-mindmap .dm-mm-more-references { margin:6px 0; width:100%; white-space:normal; }
  @media (max-width:520px) {
    .dm-mm-overview { width:100px; bottom:42px; right:10px; padding:4px; }
    .dm-mindmap .dm-mm-overview button { min-height:28px; white-space:normal; line-height:1.2; }
    .dm-mm-depth-control { flex:1 1 150px; }
    .dm-mindmap #dm-mm-depth { min-width:0; max-width:100%; }
  }

  @media (max-width: 1150px) {
    .dm-mm-workspace { grid-template-columns: minmax(0, 1fr) 245px; }
    .dm-mm-inspector { padding: 17px 14px; }
  }
  @media (max-width: 850px) {
    .dm-mm-workspace { grid-template-columns: minmax(0, 1fr); }
    .dm-mm-canvas-wrap { height: 420px; }
    .dm-mm-inspector { height: auto; max-height: 330px; border-left: 0; border-top: 1px solid var(--mm-line); }
    .dm-mm-fullscreen .dm-mm-workspace { display: flex; flex-direction: column; }
    .dm-mm-fullscreen .dm-mm-canvas-wrap { flex: 1 1 60%; min-height: 180px; }
    .dm-mm-fullscreen .dm-mm-inspector { flex: 0 1 32%; min-height: 90px; max-height: 32vh; }
  }
  @media (max-width: 520px) {
    .dm-mindmap { border-radius: 14px; margin: 22px 0; }
    .dm-mindmap .dm-mm-heading { padding: 18px 15px 12px; align-items: flex-start; flex-direction: column; gap: 13px; }
    .dm-mindmap .dm-mm-provenance { padding: 0 15px 13px; }
    .dm-mindmap .dm-mm-notice { margin: 0 15px 12px; }
    .dm-mm-toolbar { padding: 10px; }
    .dm-mm-search-wrap { flex-basis: 100%; }
    .dm-mindmap button { min-height: 38px; }
    .dm-mm-canvas-wrap { height: 360px; }
    .dm-mm-zoom { bottom: 42px; left: 10px; }
    .dm-mm-canvas-hint { line-height: 1.5; }
    .dm-mindmap.dm-mm-fullscreen { inset: 4px; border-radius: 10px; }
    .dm-mm-fullscreen .dm-mm-heading { flex-direction: row; align-items: center; padding: 10px; gap: 6px; }
    .dm-mm-fullscreen .dm-mm-subtitle, .dm-mm-fullscreen .dm-mm-eyebrow { display: none; }
    .dm-mm-fullscreen h2#dm-mm-title { font-size: 19px; }
    .dm-mm-fullscreen .dm-mm-views { padding: 2px; }
    .dm-mm-fullscreen .dm-mm-views button { padding: 5px 7px; font-size: 10px; min-height: 30px; }
    .dm-mm-fullscreen .dm-mm-provenance { font-size: 10px; padding: 0 10px 7px; }
  }
  @media (max-width: 768px) {
    body.dm-has-mindmap .kb-hints { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .dm-mindmap *, .dm-mindmap *::before, .dm-mindmap *::after { transition-duration: .001ms !important; animation-duration: .001ms !important; scroll-behavior: auto !important; }
  }
`;
