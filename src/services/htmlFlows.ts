import type { FlowReport } from "./d2Flows";
import { flowScript } from "./htmlFlowScript";

export function flowFragments(report: FlowReport | undefined, nonce: string) {
  if (!report || (!report.charts.length && !report.impact?.files.length)) return {
    toc: "", styles: "", script: "",
    markup: report?.partial ? "<p>Flow layout unavailable. Explore the source map below.</p>" : "",
  };
  const ids = new Map<string, string>();
  const compactId = (value: string) => {
    if (!ids.has(value)) ids.set(value, "d" + ids.size);
    return ids.get(value)!;
  };
  const encode = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  const chunkSize = 32;
  const chunks = <T,>(name: string, values: T[]) => {
    const output: string[] = [];
    for (let offset = 0; offset < values.length; offset += chunkSize) {
      output.push(`<script nonce="${nonce}" type="application/json" id="df-${name}-${offset / chunkSize}">${encode(values.slice(offset, offset + chunkSize))}</script>`);
    }
    return output.join("");
  };
  const charts = report.charts.map(({ nodes, edges, ...chart }) => ({
    ...chart,
    firstLabel: nodes[0]?.label,
    firstCallId: nodes[0]?.callId,
    firstPath: nodes[0]?.path,
    paths: [...new Set(nodes.map(node => node.path))],
    dataIds: chart.group === "Data flow" || chart.group === "Data flow details"
      ? [...new Set(nodes.flatMap(node => node.dataId ? [compactId(node.dataId)] : []))] : undefined,
    hasEdges: edges.length > 0,
  }));
  const data = encode({ charts, impact: report.impact, chunkSize });
  const strings = new Map<string, number>();
  const intern = (value: string) => {
    if (!strings.has(value)) strings.set(value, strings.size);
    return strings.get(value)!;
  };
  // Keep exact source links and coordinates while sharing repeated labels,
  // paths and identifiers across independently loaded diagram chunks.
  const details = report.charts.map(({ nodes, edges }) => [
    nodes.map(({ label, path, line, kind, dataId, ...metadata }) => [
      intern(label), intern(path), line, intern(kind),
      ...(dataId || Object.keys(metadata).length ? [dataId ? compactId(dataId) : null, metadata] : []),
    ]),
    edges.map(({ from, to, label, callSites, dataSite }) => [
      from, to, intern(label),
      ...(callSites || dataSite ? [
        callSites?.map(site => [site.line, site.column]) ?? null,
        ...(dataSite ? [[intern(dataSite.path), dataSite.line, dataSite.column]] : []),
      ] : []),
    ]),
  ]);
  const layouts = report.layouts.map(({ positions, routes }) => [
    positions.map(({ x, y }) => [x, y]),
    routes.map(route => route.map(({ x, y }) => [x, y])),
  ]);
  const terms = new Map<string, number>();
  const searchRows = report.charts.map(chart => [...new Set(chart.nodes.map(node => {
    const term = (node.path + " " + node.label).toLowerCase();
    if (!terms.has(term)) terms.set(term, terms.size);
    return terms.get(term)!;
  }))]);
  const searchData = encode({ terms: [...terms.keys()], rows: searchRows });
  const payloads = chunks("chart", details) + chunks("layout", layouts) +
    `<script nonce="${nonce}" type="application/json" id="df-strings">${encode([...strings.keys()])}</script>` +
    `<script nonce="${nonce}" type="application/json" id="df-search">${searchData}</script>`;
  return {
    toc: '<ul><li><a class="toc-link level-1" href="#dm-flows"><span class="toc-text">Flow explorer</span></a></li></ul>',
    styles,
    markup: `<section id="dm-flows" aria-label="Flow explorer">
      <div class="df-row df-head">
        <strong>Flow explorer</strong>
        <input type="search" aria-label="Find a diagram" placeholder="Find file or function…">
        <select data-df="category" aria-label="Diagram category"><option value="">All diagrams</option></select>
        <select aria-label="Diagram" data-df="picker"></select>
        <button data-df="page-prev" aria-label="Previous diagram page">‹</button>
        <span data-df="page" aria-live="polite"></span>
        <button data-df="page-next" aria-label="Next diagram page">›</button>
      </div>
      <div class="df-stage">
        <svg role="group" aria-label="Interactive source diagram" data-df="canvas">
          <defs><marker id="df-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="context-stroke"/></marker></defs>
          <g data-df="scene"></g>
        </svg>
        <div class="df-row df-tools"><button data-df="out" aria-label="Zoom out">−</button><button data-df="fit">Fit</button><button data-df="in" aria-label="Zoom in">+</button></div>
        <small data-df="mode"></small>
      </div>
      <div class="df-row df-controls">
        <button data-df="play">Play</button><button data-df="prev">Previous</button><button data-df="next">Next</button>
        <button data-df="reset">Restart</button>
        <select data-df="speed" aria-label="Playback speed"><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>
        <div class="df-row" data-df="choices"></div>
      </div>
      <div class="df-row df-info">
        <div aria-live="polite"><strong data-df="detail"></strong><div data-df="path"></div></div>
        <button data-df="open">Open flow</button>
        <a data-df="docs">File notes</a><a data-df="source" target="_blank" rel="noopener">Source ↗</a>
      </div>
      <section data-df="impact-panel" class="df-impact" hidden aria-label="Change impact results">
        <strong data-df="impact-summary" aria-live="polite"></strong>
        <p>Potential impact via resolved static links, not a prediction of runtime failures. File roots follow imports and cross-file calls; function roots follow resolved JS/TS callers and entry registrations. Dynamic or unresolved links may be missing.</p>
        <div class="df-row"><select data-df="impact-category" aria-label="Impact results"><option value="files">Affected files</option><option value="callers">Affected callers</option><option value="journeys">Affected entries</option></select>
        <button data-df="impact-prev">Previous results</button><span data-df="impact-page" aria-live="polite"></span><button data-df="impact-next">Next results</button></div>
        <ul data-df="impact-list"></ul>
      </section>
      ${report.journeyOmitted ? "<small>" + report.journeyOmitted + " additional entry candidates omitted from bounded journey previews. Explore the call graphs for details.</small>" : ""}
      ${report.partial ? "<small>Some diagrams were unavailable. See file notes for details.</small>" : ""}
    </section>`,
    script: `<script nonce="${nonce}" type="application/json" id="df-data">${data}</script>${payloads}
    <script nonce="${nonce}">${flowScript}</script>`,
  };
}

const styles = String.raw`
#dm-flows {border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);overflow:hidden;margin:12px 0 28px;color:var(--text-primary);font:13px/1.45 system-ui,sans-serif}
#dm-flows [hidden] {display:none!important}
#dm-flows .df-row {display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
#dm-flows .df-head,#dm-flows .df-controls,#dm-flows .df-info {padding:12px 16px}
#dm-flows .df-head strong {font-size:16px;margin-right:auto}
#dm-flows :is(button,input,select) {background:var(--bg-secondary);color:inherit;font:inherit;border:1px solid var(--jelly-border);border-radius:8px;padding:7px 10px;cursor:pointer;max-width:100%;min-width:0}
#dm-flows input {cursor:text;width:165px}
#dm-flows [data-df=picker] {flex:1 1 240px}
#dm-flows [data-df=play] {background:#2456cb;color:white;min-width:76px;font-weight:650}
#dm-flows button:hover:not(:disabled),#dm-flows [data-df=choices] button {border-color:var(--accent)}
#dm-flows button:disabled {opacity:.48;cursor:default}
#dm-flows .df-stage {position:relative;background:radial-gradient(circle at 1px 1px,var(--jelly-border) 1px,transparent 1.5px) 0 0/18px 18px,var(--bg-secondary);border-block:1px solid var(--jelly-border)}
#dm-flows svg {display:block;width:100%;height:clamp(280px,42vh,540px);touch-action:none;cursor:grab}
#dm-flows .df-tools {position:absolute;right:10px;bottom:10px;gap:3px}
#dm-flows .df-tools button {padding:4px 10px}
#dm-flows small {position:absolute;top:9px;left:12px;font-size:11px;color:var(--text-secondary);background:var(--bg-secondary);pointer-events:none}
#dm-flows > small {position:static;display:block;padding:8px}
#dm-flows .df-info {border-top:1px solid var(--jelly-border);overflow-wrap:anywhere}
#dm-flows .df-impact {border-top:1px solid var(--jelly-border);padding:12px 16px;overflow-wrap:anywhere}
#dm-flows .df-impact p {margin:6px 0 12px;color:var(--text-secondary)}
#dm-flows .df-impact ul {list-style:none;margin:8px 0 0;padding:0}
#dm-flows .df-impact li {display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--jelly-border)}
#dm-flows .df-impact li strong {flex:1 1 160px;min-width:0}
#dm-flows .df-info>div {flex:1 1 230px;min-width:0}
#dm-flows [data-df=path] {color:var(--text-secondary);font:12px/1.6 monospace}
#dm-flows [role=button] {cursor:pointer;outline:none}
#dm-flows rect {fill:var(--bg-secondary);stroke:var(--jelly-border-accent);stroke-width:1.6}
#dm-flows text {font:600 14px system-ui;fill:var(--text-primary);text-anchor:middle}
#dm-flows .df-tag {fill:var(--accent);font:700 10px system-ui;letter-spacing:1px}
#dm-flows .decision .df-tag {fill:#cc8614}
#dm-flows .error .df-tag {fill:#ed576c}
#dm-flows .end .df-tag {fill:#159879}
#dm-flows :is(.current,:focus,:hover)>rect {stroke:var(--accent);stroke-width:3;fill:color-mix(in srgb,var(--accent) 13%,var(--bg-secondary))}
#dm-flows .df-edge {fill:none;stroke:var(--text-muted);stroke-width:2;marker-end:url(#df-arrow)}
#dm-flows .df-trace {fill:none;stroke:transparent;stroke-width:3;pointer-events:none}
#dm-flows .df-trace.active,#dm-flows .df-trace.travel {stroke:var(--accent);marker-end:url(#df-arrow)}
#dm-flows .df-trace.travel {stroke-dasharray:1;animation:df-run var(--df-time) ease-out both}
#dm-flows .playing .current rect {animation:df-focus var(--df-time) ease-in-out}
#dm-flows .df-label {font-size:12px;paint-order:stroke;stroke:var(--bg-secondary);stroke-width:6px}
@keyframes df-run {from {stroke-dashoffset:1} to {stroke-dashoffset:0}}
@keyframes df-focus {50% {stroke-width:5}}
@media(prefers-reduced-motion:reduce){#dm-flows .df-trace.travel,#dm-flows .playing .current rect {animation:none}}
`;
