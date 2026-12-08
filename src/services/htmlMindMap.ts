import type { MindMapData } from "./mindMapModel";
import { relativeSourceHref } from "./sourceLink";
import { HTML_MIND_MAP_STYLES } from "./htmlMindMapStyles";
import { HTML_MIND_MAP_SCRIPT } from "./htmlMindMapScript";

export interface MindMapFragments {
  styles: string;
  markup: string;
  script: string;
  tocHtml: string;
}

/** Self-contained rendering; source and model strings are always data, never markup. */
export function renderMindMapFragments(
  data?: MindMapData,
  scriptNonce = "",
): MindMapFragments {
  if (!data || data.files.length === 0) {
    return { styles: "", markup: "", script: "", tocHtml: "" };
  }
  const nonce = scriptNonce ? ` nonce="${escapeHtml(scriptNonce)}"` : "";
  const payload = JSON.stringify({
    ...data,
    sourceHrefs: data.files.map((file) => [file.path, relativeSourceHref(file.path)]),
  }).replace(/[<>&\u2028\u2029]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const fallback = data.files.slice(0, 24).map((file) =>
    `<li><a href="${escapeHtml(relativeSourceHref(file.path))}">${escapeHtml(file.path)}</a></li>`,
  ).join("");

  return {
    styles: HTML_MIND_MAP_STYLES,
    tocHtml: '<ul><li><a class="toc-link level-1" href="#documint-mind-map"><span class="toc-text">Mind map</span></a></li></ul>',
    markup: `
<section class="dm-mindmap" id="documint-mind-map" aria-labelledby="dm-mm-title">
  <div class="dm-mm-heading">
    <div><p class="dm-mm-eyebrow">Explore the project</p><h2 id="dm-mm-title">Mind map</h2><p class="dm-mm-subtitle">Explore architecture, trace dependencies and follow ideas to their source.</p></div>
    <div class="dm-mm-views" role="group" aria-label="Mind map view">
      <button type="button" data-mm-view="local" aria-pressed="${data.ai ? "false" : "true"}">Source map</button>
      ${data.ai ? '<button type="button" data-mm-view="ai" aria-pressed="true">AI concepts</button>' : ""}
    </div>
  </div>
  <p class="dm-mm-provenance" id="dm-mm-provenance"></p>
  ${data.notice ? `<p class="dm-mm-notice">${escapeHtml(data.notice)}</p>` : ""}
  <div class="dm-mm-toolbar" aria-label="Mind map controls">
    <div class="dm-mm-search-wrap"><label class="dm-mm-sr" for="dm-mm-search">Search map nodes, source files and symbols</label><input id="dm-mm-search" type="search" placeholder="Find an idea, file or symbol…" autocomplete="off" spellcheck="false"><span class="dm-mm-search-count" id="dm-mm-search-count" aria-live="polite"></span><button type="button" data-mm-action="previous" aria-label="Previous search result" disabled>↑</button><button type="button" data-mm-action="next" aria-label="Next search result" disabled>↓</button></div>
    <div class="dm-mm-actions dm-mm-layouts" role="group" aria-label="Map layout"><span class="dm-mm-control-label" aria-hidden="true">View</span><button type="button" data-mm-layout="radial" aria-pressed="true">Radial</button><button type="button" data-mm-layout="tree" aria-pressed="false">Tree</button><button type="button" data-mm-action="dependencies" aria-pressed="false">Dependencies</button><button type="button" data-mm-action="focus">Focus</button></div>
    <div class="dm-mm-actions" role="group" aria-label="Branch controls"><button type="button" data-mm-action="expand">Expand all</button><button type="button" data-mm-action="collapse">Overview</button><button type="button" data-mm-action="fullscreen" aria-pressed="false">Fullscreen</button></div>
    <div class="dm-mm-actions dm-mm-downloads" role="group" aria-label="Download current map view"><span class="dm-mm-control-label" aria-hidden="true">Export</span><button type="button" data-mm-action="svg" title="Download the visible branches as a vector image">SVG</button><button type="button" data-mm-action="png" title="Download the visible branches as an image">PNG</button></div>
  </div>
  <div class="dm-mm-navigation"><div class="dm-mm-actions"><button type="button" data-mm-action="back" disabled aria-label="Previous focus">← Back</button><button type="button" data-mm-action="home" disabled>Project</button><span id="dm-mm-breadcrumb" aria-live="polite"></span></div><label class="dm-mm-depth-control">Detail <select id="dm-mm-depth" aria-label="Mind map detail level"><option value="1">Overview</option><option value="2">Files / features</option><option value="3">Symbols / concepts</option><option value="4">Deep detail</option><option value="5">Full detail</option></select></label><span id="dm-mm-detail-level" class="dm-mm-sr" aria-live="polite">Overview</span></div>
  <div class="dm-mm-legend" id="dm-mm-legend" hidden><span data-mm-key="selected">Selected</span><span data-mm-key="uses">Uses</span><span data-mm-key="used-by">Used by</span><span data-mm-key="indirect">Indirect</span><span data-mm-key="cycle">Cycle</span><span data-mm-key="both">Both directions</span></div>
  <div class="dm-mm-workspace">
    <div class="dm-mm-canvas-wrap">
      <svg class="dm-mm-canvas" role="tree" aria-label="Project mind map" aria-describedby="dm-mm-help" xmlns="http://www.w3.org/2000/svg"><g class="dm-mm-world"></g></svg>
      <div class="dm-mm-overview" aria-label="Map navigator"><span>Navigator</span><svg id="dm-mm-overview" viewBox="0 0 160 100" role="img" aria-label="Overview of visible branches and current viewport"><g id="dm-mm-overview-nodes"></g><rect id="dm-mm-overview-camera" rx="2"></rect></svg><button type="button" data-mm-action="recenter" aria-label="Center on selected node">Center selection</button></div>
      <div class="dm-mm-zoom" role="group" aria-label="Mind map zoom"><button type="button" data-mm-action="zoom-out" aria-label="Zoom out">−</button><span id="dm-mm-zoom-value">100%</span><button type="button" data-mm-action="zoom-in" aria-label="Zoom in">+</button><button type="button" data-mm-action="fit">Fit</button></div>
      <p class="dm-mm-canvas-hint" id="dm-mm-help">Drag to pan · Ctrl/⌘ + scroll for detail · Double-click to focus · Click navigator to move</p>
    </div>
    <aside class="dm-mm-inspector" aria-label="Selected mind map node"><div id="dm-mm-details"></div></aside>
  </div>
  <div class="dm-mm-footer"><span id="dm-mm-coverage"></span><span id="dm-mm-status" role="status" aria-live="polite">Preparing map…</span></div>
  <details class="dm-mm-fallback"><summary>Source files</summary><ul>${fallback}</ul>${data.files.length > 24 ? `<p>First 24 of ${data.files.length} files. The interactive map and documentation contain the complete source index.</p>` : ""}</details>
  <noscript><p>Enable JavaScript for the interactive map. Source links above remain available.</p></noscript>
  <script${nonce} type="application/json" id="dm-mindmap-data">${payload}</script>
</section>`,
    script: `<script${nonce}>\n${HTML_MIND_MAP_SCRIPT}\n</script>`,
  };
}

function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
