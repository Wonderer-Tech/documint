import type { FlowReport } from "./d2Flows";

export function apiExplorerFragments(report: FlowReport | undefined, nonce: string) {
  if (!report?.api) return { toc:"",markup:"",styles:"",script:"" };
  // Store only data; no source string is interpreted as markup or script.
  const targets=new Set(report.api.operations.flatMap(op=>op.handlers.map(h=>h.id)));
  const journeys=new Set(report.api.operations.map(op=>op.journeyId));
  const data = JSON.stringify({ ...report.api, charts: report.charts.flatMap((chart,index) =>
    (chart.journeyId&&journeys.has(chart.journeyId)||chart.functionId&&targets.has(chart.functionId))
      ? [{ index, group:chart.group, journeyId:chart.journeyId, functionId:chart.functionId }] : []) }).replace(/</g,"\\u003c");
  return {
    toc:'<ul><li><a class="toc-link level-1" href="#dm-api"><span class="toc-text">API explorer</span></a></li></ul>',
    styles,
    markup:`<section id="dm-api" aria-label="Interactive API explorer">
      <div class="da-head"><h2 id="dm-api-heading">API explorer</h2><span data-da="count" role="status"></span></div>
      <div class="da-filters">
        <input data-da="search" type="search" aria-label="Search API endpoints" placeholder="Search path, method, handler or source…">
        <select data-da="method" aria-label="Filter by HTTP method"><option value="">All methods</option></select>
        <select data-da="origin" aria-label="Filter by evidence"><option value="">All evidence</option><option>Express</option><option>Next.js</option><option>OpenAPI</option><option>Swagger</option></select>
      </div>
      <div class="da-grid">
        <div class="da-list"><div data-da="list" role="group" aria-label="Endpoints"></div>
          <div class="da-pages"><button type="button" data-da="prev">Previous</button><span data-da="page" aria-live="polite"></span><button type="button" data-da="next">Next</button></div>
        </div>
        <div data-da="detail" class="da-detail" aria-label="Endpoint details"></div>
      </div>
      <p class="da-note">Static source and contract evidence, not a live API client. Mount paths are candidates, handler order is registration order, and runtime validation, authentication and response values are not inferred.</p>
      ${report.api.unavailableContracts ? '<p class="da-note">'+report.api.unavailableContracts+' contract file(s) could not be parsed; inspect their source.</p>' : ''}
    </section>`,
    script:`<script nonce="${nonce}" type="application/json" id="da-data">${data}</script><script nonce="${nonce}">${apiExplorerScript}</script>`
  };
}

export const apiExplorerScript = String.raw`
(() => {
  const root = document.getElementById('dm-api');
  if (!root) return;
  const {operations,charts} = JSON.parse(document.getElementById('da-data').textContent);
  const get = name => root.querySelector('[data-da="'+name+'"]');
  const list = get('list'), detail = get('detail'), search = get('search'), method = get('method'), origin = get('origin');
  const byId = new Map(operations.map(op=>[op.id,op]));
  const journeys = new Map(), functions = new Map();
  for (const c of charts) {
    if (c.journeyId) journeys.set(c.journeyId,c.index);
    if (c.functionId && ['Execution','Calls','Data flow'].includes(c.group)) {
      if (!functions.has(c.functionId)) functions.set(c.functionId,new Map());
      if (!functions.get(c.functionId).has(c.group)) functions.get(c.functionId).set(c.group,c.index);
    }
  }
  const label = op => op.mountedPatterns.length === 1 ? op.mountedPatterns[0] : op.pattern || '(dynamic or withheld path)';
  const searchable = operations.map(op=>({op,text:[op.method,op.origin,op.pattern,...op.mountedPatterns,op.file,
    ...op.handlers.map(h=>[h.name,h.file].join(' '))].join(' ').toLowerCase()}));
  let selected, page=0, filtered=[], pageSize=24;
  function element(tag,text,parent,cls) {
    const e=document.createElement(tag);
    if (text !== undefined) e.textContent=text;
    if (cls) e.className=cls;
    if (parent) parent.appendChild(e);
    return e;
  }
  function button(text,parent,action,cls) {
    const b=element('button',text,parent,cls); b.type='button'; b.onclick=action; return b;
  }
  function source(parent,file,line) {
    if (!file) return;
    const segments=file.replace(/\\/g,'/').split('/');
    if (segments.some(s=>!s || s==='..' || s==='.') || /^[A-Za-z]:/.test(file)) return;
    const a=element('a',file+':'+(line||1)+' ↗',parent);
    a.href='../'+segments.map(encodeURIComponent).join('/')+'#L'+(line||1);
    a.target='_blank'; a.rel='noopener';
  }
  function flow(parent,text,index) {
    if (index === undefined) return;
    button(text,parent,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index}})));
  }
  function pill(op,parent) {
    const e=element('span',op.method,parent,'da-method');e.dataset.method=op.method;
  }
  function group(parent,title) { const g=element('div',undefined,parent,'da-group');element('h3',title,g);return g; }
  function fields(parent,values) {
    if (!values?.length) return;
    const ul=element('ul',undefined,parent,'da-fields');
    for (const field of values) element('li',field.name+(field.type?' · '+field.type:'')+
      (field.required===true?' · required':field.required===false?' · optional':''),ul);
  }
  function evidence(parent,requests,responses,file,declared) {
    const grid=element('div',undefined,parent,'da-evidence');
    const req=group(grid,declared?'Declared request':'Request access');
    if (!requests.length) element('p','No explicit evidence found.',req,'da-muted');
    for (const r of requests) {
      const item=element('div',undefined,req,'da-fact');
      element('strong',[r.location,r.name,r.type,r.media].filter(Boolean).join(' · '),item);
      if (r.required !== undefined) element('span',r.required?'Required':'Optional',item,'da-muted');
      fields(item,r.fields);
      if (r.line) source(item,file,r.line);
    }
    const res=group(grid,declared?'Declared responses':'Response calls');
    if (!responses.length) element('p','No explicit evidence found.',res,'da-muted');
    for (const r of responses) {
      const item=element('div',undefined,res,'da-fact');
      element('strong',[r.status || 'Status not established',r.method,r.type,r.media].filter(Boolean).join(' · '),item);
      fields(item,r.fields);
      if (r.line) source(item,file,r.line);
    }
  }
  function select(op,focus=false) {
    selected=op;
    detail.replaceChildren();
    if (!op) {
      element('p',operations.length?'No endpoints match the filters.':'No supported Next.js routes, Express registrations or OpenAPI/Swagger operations found.',detail,'da-muted');
      return;
    }
    const head=element('div',undefined,detail,'da-title');
    pill(op,head);element('strong',label(op),head);
    element('p',(op.origin==='Express'||op.origin==='Next.js')?'Source registration':'Declared API contract · not verified implementation',detail,'da-muted');
    const links=element('div',undefined,detail,'da-links');source(links,op.file,op.line);
    flow(links,'Feature journey',journeys.get(op.journeyId));
    if ((op.origin==='Express'||op.origin==='Next.js')) {
      const paths=group(detail,'Route evidence');
      element('p','Registration: '+(op.pattern||'dynamic or withheld'),paths);
      if (op.mountedPatterns.length) {
        const ul=element('ul',undefined,paths);
        for (const path of op.mountedPatterns) element('li','Candidate: '+path,ul);
      } else element('p','No proven application mount path.',paths,'da-muted');
      if (op.request.length) evidence(paths,op.request,[],op.file,false);
      const chain=group(detail,'Registered handler chain');
      if (!op.handlers.length) element('p','No handler evidence.',chain,'da-muted');
      for (const [i,h] of op.handlers.entries()) {
        const card=element('div',undefined,chain,'da-handler');
        element('strong',(i+1)+'. '+(h.name||'Unresolved handler'),card);
        if (h.id) {
          const l=element('div',undefined,card,'da-links');source(l,h.file,h.line);
          for (const [group,index] of functions.get(h.id)||[]) flow(l,group,index);
          evidence(card,h.request,h.responses,h.file,false);
        } else element('p','Target cannot be resolved statically.',card,'da-muted');
      }
    } else evidence(detail,op.request,op.responses,op.file,true);
    if (op.matches.length) {
      const matches=group(detail,'Matching path and method (not a verified binding)');
      for (const id of op.matches) {
        const match=byId.get(id); if (!match) continue;
        button(match.origin+' · '+match.method+' '+label(match)+' · '+match.file,matches,()=>{
          search.value=''; method.value=''; origin.value=''; selected=match;
          refresh(true); detail.scrollIntoView({block:'nearest'});
        });
      }
    }
    if (focus) detail.scrollIntoView({block:'nearest'});
  }
  function refresh(keepSelection=false) {
    const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    filtered=searchable.filter(({op,text})=>(!method.value||op.method===method.value)&&
      (!origin.value||op.origin===origin.value)&&terms.every(term=>text.includes(term))).map(x=>x.op);
    if (keepSelection && selected && filtered.includes(selected)) page=Math.floor(filtered.indexOf(selected)/pageSize);
    else page=0;
    if (!filtered.includes(selected)) selected=filtered[page*pageSize];
    renderPage();
  }
  function renderPage() {
    list.replaceChildren();
    const count=filtered.length, pages=Math.max(1,Math.ceil(count/pageSize));
    page=Math.max(0,Math.min(page,pages-1));
    get('count').textContent=count+' of '+operations.length+' endpoints';
    get('page').textContent=(page+1)+' / '+pages;
    get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
    const slice=filtered.slice(page*pageSize,(page+1)*pageSize);
    if (!slice.includes(selected)) selected=slice[0];
    for (const op of slice) {
      const b=button(undefined,list,()=>{selected=op;renderPage();},'da-endpoint');
      b.setAttribute('aria-pressed',String(op===selected));pill(op,b);
      const text=element('span',undefined,b);element('strong',label(op),text);
      element('small',op.origin+' · '+op.file+':'+op.line,text);
    }
    select(selected);
  }
  for (const value of [...new Set(operations.map(op=>op.method))].sort()) {
    const opt=element('option',value,method);opt.value=value;
  }
  search.oninput=()=>refresh();method.onchange=()=>refresh();origin.onchange=()=>refresh();
  get('prev').onclick=()=>{page--;renderPage();};get('next').onclick=()=>{page++;renderPage();};
  refresh();
})();
`;

const styles=String.raw`
#dm-api{margin:12px 0 28px;color:var(--text-primary);background:var(--jelly-surface-strong);border:1px solid var(--jelly-border);border-radius:18px;padding:16px;font:13px/1.5 system-ui,sans-serif}
#dm-api .da-head,#dm-api .da-filters,#dm-api .da-title,#dm-api .da-links,#dm-api .da-pages{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
#dm-api .da-head h2{font-size:17px;margin:0 auto 0 0;padding:0;background:none;border:0}
#dm-api [data-da=count],#dm-api small,#dm-api .da-muted,#dm-api .da-note{color:var(--text-secondary);font-size:12px}
#dm-api .da-filters{margin:12px 0}
#dm-api :is(input,select,button){font:inherit;color:inherit;background:var(--bg-secondary);border:1px solid var(--jelly-border);border-radius:8px;padding:7px 10px;min-width:0;max-width:100%}
#dm-api input{flex:1 1 220px}#dm-api button{cursor:pointer}#dm-api button:disabled{opacity:.45;cursor:default}#dm-api button:hover:not(:disabled),#dm-api button:focus-visible{border-color:var(--accent)}
#dm-api .da-grid{display:grid;grid-template-columns:minmax(210px,1fr) minmax(0,2fr);gap:12px}
#dm-api .da-list,#dm-api .da-detail{min-width:0;overflow-wrap:anywhere}
#dm-api .da-list [data-da=list]{display:grid;gap:5px;max-height:580px;overflow:auto;padding:2px}
#dm-api .da-endpoint{display:flex;align-items:flex-start;gap:8px;text-align:left;width:100%;padding:10px}
#dm-api .da-endpoint span:last-child{min-width:0}#dm-api .da-endpoint strong,#dm-api .da-endpoint small{display:block}
#dm-api .da-endpoint[aria-pressed=true]{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--bg-secondary))}
#dm-api .da-method{font:700 11px/1.4 system-ui;letter-spacing:.03em;color:var(--accent);border:1px solid currentColor;border-radius:5px;padding:3px 6px;flex:none}
#dm-api .da-method[data-method=GET]{color:#169c78}#dm-api .da-method[data-method=POST]{color:#5689e8}#dm-api .da-method:is([data-method=PATCH],[data-method=PUT]){color:#ce8e32}#dm-api .da-method[data-method=DELETE]{color:#e65c76}
#dm-api .da-pages{justify-content:space-between;margin-top:8px}
#dm-api .da-detail{border:1px solid var(--jelly-border);border-radius:12px;padding:12px}
#dm-api .da-title{font-size:16px}#dm-api h3{font-size:13px;margin:0 0 8px;padding:0;border:0;background:none}
#dm-api .da-group{margin-top:12px}#dm-api .da-group p,#dm-api .da-note{margin:6px 0}
#dm-api ul{padding-left:18px;margin:6px 0}
#dm-api .da-links{margin:8px 0}
#dm-api .da-handler{border:1px solid var(--jelly-border);border-radius:9px;padding:10px;margin:8px 0}
#dm-api .da-evidence{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
#dm-api .da-evidence>.da-group{border:1px solid var(--jelly-border);border-radius:8px;padding:8px;min-width:0}
#dm-api .da-fact{padding:6px 0;border-bottom:1px solid var(--jelly-border)}
#dm-api .da-fact:last-child{border:0}#dm-api .da-fact a,#dm-api .da-fact .da-muted{display:block}
#dm-api a{overflow-wrap:anywhere}#dm-api .da-group>button{display:block;margin:5px 0;text-align:left}
@media(max-width:760px){#dm-api .da-grid,#dm-api .da-evidence{grid-template-columns:minmax(0,1fr)}#dm-api .da-list [data-da=list]{max-height:300px}}
`;
