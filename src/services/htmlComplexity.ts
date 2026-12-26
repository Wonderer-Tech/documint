import type { FlowReport } from "./d2Flows";
export function complexityFragments(report:FlowReport|undefined,nonce:string){
  if(!report?.complexity)return {toc:"",markup:"",styles:"",script:""};
  const charts=report.charts.flatMap((c,index)=>c.group==="Execution"&&c.nodes.length?[{index,path:c.nodes[0].path,line:c.nodes[0].line,name:c.nodes[0].label}]:[]);
  const data=JSON.stringify({...report.complexity,charts}).replace(/</g,"\\u003c");
  return {toc:'<ul><li><a class="toc-link level-1" href="#dm-complexity"><span class="toc-text">Code complexity</span></a></li></ul>',styles,
    markup:`<section id="dm-complexity" aria-label="Code complexity heatmap">
      <div class="cx-head"><h2>Code complexity heatmap</h2><span data-cx="summary" role="status"></span></div>
      <div class="cx-head"><input data-cx="search" type="search" aria-label="Find file or routine" placeholder="Find a file or routine…"><select data-cx="language" aria-label="Filter language"><option value="">All languages</option></select><select data-cx="metric" aria-label="Heatmap metric"><option value="complexity">Cyclomatic estimate</option><option value="nesting">Control nesting</option><option value="lines">Physical line span</option></select><select data-cx="severity" aria-label="Filter heatmap band"><option value="">All bands</option><option value="1">Low</option><option value="2">Moderate</option><option value="3">High</option><option value="4">Very high</option><option value="0">Not measured</option></select></div>
      <div data-cx="legend" class="cx-head cx-legend" aria-label="Heatmap legend"></div>
      <div data-cx="tiles" class="cx-tiles" role="group" aria-label="File complexity heatmap"></div>
      <div class="cx-head"><button data-cx="prev" type="button">Previous files</button><span data-cx="page" role="status"></span><button data-cx="next" type="button">Next files</button></div>
      <div class="cx-grid"><div><h3 data-cx="file"></h3><div data-cx="routines" class="cx-routines" role="group" aria-label="Routine complexity"></div><div class="cx-head"><button data-cx="rprev" type="button">Previous routines</button><span data-cx="rpage"></span><button data-cx="rnext" type="button">Next routines</button></div></div><div data-cx="detail" class="cx-detail" aria-live="polite"></div></div>
      <p class="cx-muted">Static metrics, not a bug or security-risk score. Cyclomatic estimate = 1 + recognized decisions, loops, non-default cases, catches and short-circuit operations. Nesting counts control constructs, not braces. Line span includes comments and whitespace. Language grammars differ; unmeasured code is never marked low complexity.</p>
    </section>`,
    script:`<script nonce="${nonce}" type="application/json" id="cx-data">${data}</script><script nonce="${nonce}">${complexityScript}</script>`};
}
export const complexityScript=String.raw`
(()=>{
  const root=document.getElementById('dm-complexity');if(!root)return;
  const {files,charts}=JSON.parse(document.getElementById('cx-data').textContent);
  const get=n=>root.querySelector('[data-cx="'+n+'"]');
  const make=(tag,text,parent,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent.appendChild(e);return e;};
  const button=(text,parent,action)=>{const b=make('button',text,parent);b.type='button';b.onclick=action;return b;};
  const search=get('search'),language=get('language'),metric=get('metric'),severity=get('severity'),tiles=get('tiles'),list=get('routines'),detail=get('detail');
  const thresholds={complexity:[5,10,20],nesting:[1,3,5],lines:[20,50,100]},names=['Not measured','Low','Moderate','High','Very high'];
  const labels={complexity:'Cyclomatic estimate',nesting:'Control nesting',lines:'Physical line span'};
  const key={complexity:'maxComplexity',nesting:'maxNesting',lines:'maxLines'};
  let selected,selectedRoutine,filtered=[],page=0,rpage=0;
  const fsize=36,rsize=20;
  function band(value){if(value===null||value===undefined)return 0;const limits=thresholds[metric.value];return value<=limits[0]?1:value<=limits[1]?2:value<=limits[2]?3:4;}
  function source(parent,path,line){
    const parts=path.replace(/\\/g,'/').split('/');
    if(parts.some(x=>!x||x==='..'||x==='.')||/^[A-Za-z]:/.test(path))return;
    const a=make('a',path+':'+line+' ↗',parent);a.href='../'+parts.map(encodeURIComponent).join('/')+'#L'+line;a.target='_blank';a.rel='noopener';
  }
  function updateLegend(){
    const legend=get('legend');legend.replaceChildren();const l=thresholds[metric.value];
    for(const [i,text] of ['Not measured', '≤ '+l[0],(l[0]+1)+'–'+l[1],(l[1]+1)+'–'+l[2],'> '+l[2]].entries()){
      const item=make('span',names[i]+' · '+text,legend,'cx-chip');item.dataset.band=String(i);
    }
  }
  const lang=[...new Set(files.map(f=>f.language))].sort();for(const name of lang){const o=make('option',name,language);o.value=name;}
  const stats=files.reduce((a,f)=>[a[0]+(f.state==='measured'?1:0),a[1]+f.routineCount,a[2]+f.high,a[3]+f.omitted], [0,0,0,0]);
  get('summary').textContent=stats[0]+' / '+files.length+' measured files · '+stats[1]+' routines/scopes · '+stats[2]+' retained high/very high CC'+(stats[3]?' · '+stats[3]+' routine rows omitted':'');
  function terms(){return search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);}
  function matches(f,r,t){return t.every(x=>(f.path+' '+f.language+' '+(r?.name||'')).toLowerCase().includes(x));}
  function matchingRoutines(f){return f.routines.filter(r=>matches(f,r,terms())).sort((a,b)=>b[metric.value]-a[metric.value]||a.line-b.line||a.column-b.column);}
  function refresh(){
    updateLegend();const t=terms(),m=key[metric.value];
    filtered=files.filter(f=>(!language.value||f.language===language.value)&&(!severity.value||String(band(f[m]))===severity.value)&&
      (matches(f,undefined,t)||f.routines.some(r=>matches(f,r,t)))).sort((a,b)=>(b[m]??-1)-(a[m]??-1)||a.path.localeCompare(b.path));
    page=0;rpage=0;if(!filtered.includes(selected))selected=filtered[0];if(selected)page=Math.floor(filtered.indexOf(selected)/fsize);
    renderFiles();
  }
  function renderFiles(){
    tiles.replaceChildren();const pages=Math.max(1,Math.ceil(filtered.length/fsize));page=Math.min(Math.max(0,page),pages-1);
    const slice=filtered.slice(page*fsize,page*fsize+fsize);if(!slice.includes(selected)){selected=slice[0];selectedRoutine=undefined;rpage=0;}
    get('page').textContent=filtered.length+' files · '+(page+1)+' / '+pages;get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
    for(const f of slice){
      const value=f[key[metric.value]],b=button(undefined,tiles,()=>{selected=f;selectedRoutine=undefined;rpage=0;renderFiles();});
      b.dataset.band=String(band(value));b.setAttribute('aria-pressed',String(f===selected));
      make('strong',value===null?'—':String(value),b);make('span',f.path,b);make('small',f.language+' · '+f.routineCount+' routines/scopes',b);
      b.title=f.path+' · '+(value===null?'No measured routine':labels[metric.value]+' '+value);
    }
    renderRoutines();
  }
  function renderRoutines(){
    list.replaceChildren();const file=get('file');
    if(!selected){file.textContent='No matching files';detail.replaceChildren();get('rpage').textContent='0 / 0';get('rprev').disabled=get('rnext').disabled=true;return;}
    const f=selected,rs=matchingRoutines(f),pages=Math.max(1,Math.ceil(rs.length/rsize));rpage=Math.min(Math.max(0,rpage),pages-1);
    file.textContent=f.path+' · '+(f.method||f.state);
    if(f.reason)make('p',f.reason,list,'cx-muted');if(f.omitted)make('p',f.omitted+' lower-ranked routine rows omitted by safety limit.',list,'cx-muted');
    const slice=rs.slice(rpage*rsize,rpage*rsize+rsize);if(!slice.includes(selectedRoutine))selectedRoutine=slice[0];
    get('rpage').textContent=rs.length+' routines/scopes · '+(rpage+1)+' / '+pages;get('rprev').disabled=rpage===0;get('rnext').disabled=rpage+1>=pages;
    for(const r of slice){
      const b=button(undefined,list,()=>{selectedRoutine=r;renderRoutines();});b.dataset.band=String(band(r[metric.value]));b.setAttribute('aria-pressed',String(r===selectedRoutine));
      make('strong',r.name,b);make('small','L'+r.line+' · CC '+r.complexity+' · depth '+r.nesting+' · '+r.lines+' lines',b);
    }
    renderDetail();
  }
  function renderDetail(){
    detail.replaceChildren();const f=selected,r=selectedRoutine;
    if(!r){make('p',f.state==='measured'?'No matching measured routines.':f.reason||'Not measured.',detail,'cx-muted');return;}
    make('h3',r.name,detail);source(detail,f.path,r.line);
    const row=make('div',undefined,detail,'cx-head');
    for(const k of ['complexity','nesting','lines']){const card=make('div',undefined,row,'cx-metric');make('strong',String(r[k]),card);make('small',labels[k],card);}
    const candidates=charts.filter(c=>c.path===f.path&&c.line===r.line&&c.name===r.name);
    if(candidates.length===1)button('Open execution flow',detail,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:candidates[0].index}})));
    make('h4','Decision breakdown',detail);
    for(const [k,n] of Object.entries(r.counts)){const line=make('div',undefined,detail,'cx-breakdown');make('span',k,line);make('strong',String(n),line);}
    make('h4','Source evidence',detail);
    if(!r.sites.length)make('p','No counted decision sites.',detail,'cx-muted');
    for(const s of r.sites){const line=make('div',undefined,detail,'cx-site');make('strong',s.kind+' × '+s.count,line);source(line,f.path,s.line);}
    if(r.omittedSites)make('p',r.omittedSites+' additional decision occurrences included in the score but not listed.',detail,'cx-muted');
  }
  search.oninput=language.onchange=metric.onchange=severity.onchange=()=>{selectedRoutine=undefined;refresh();};
  get('prev').onclick=()=>{page--;renderFiles();};get('next').onclick=()=>{page++;renderFiles();};
  get('rprev').onclick=()=>{rpage--;renderRoutines();};get('rnext').onclick=()=>{rpage++;renderRoutines();};
  refresh();
})();
`;
const styles=String.raw`
#dm-complexity{margin:12px 0 28px;padding:16px;border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);color:var(--text-primary);font:13px/1.5 system-ui,sans-serif;min-width:0}
#dm-complexity .cx-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}
#dm-complexity h2{font-size:17px;margin:0 auto 0 0;padding:0;border:0;background:none}#dm-complexity h3,#dm-complexity h4{font-size:14px;margin:8px 0;padding:0;border:0;background:none;overflow-wrap:anywhere}
#dm-complexity :is(button,input,select){font:inherit;color:inherit;border:1px solid var(--jelly-border);background:var(--bg-secondary);border-radius:8px;padding:7px;min-width:0;max-width:100%}
#dm-complexity input{flex:1 1 220px}#dm-complexity button{cursor:pointer;text-align:left;overflow-wrap:anywhere}#dm-complexity button:disabled{opacity:.45}#dm-complexity button[aria-pressed=true],#dm-complexity button:hover:not(:disabled){outline:2px solid var(--accent);outline-offset:1px}
#dm-complexity [data-band="0"]{--heat:#88919e}#dm-complexity [data-band="1"]{--heat:#279c78}#dm-complexity [data-band="2"]{--heat:#d1a13d}#dm-complexity [data-band="3"]{--heat:#dc793a}#dm-complexity [data-band="4"]{--heat:#d85a70}
#dm-complexity .cx-chip{padding:4px 7px;border-left:4px solid var(--heat);background:color-mix(in srgb,var(--heat) 14%,var(--bg-secondary));border-radius:4px;font-size:11px}
#dm-complexity .cx-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,132px),1fr));gap:6px}
#dm-complexity .cx-tiles button{display:grid;gap:4px;min-height:100px;border-left:5px solid var(--heat);background:color-mix(in srgb,var(--heat) 18%,var(--bg-secondary))}
#dm-complexity .cx-tiles strong{font-size:23px;line-height:1.1;font-variant-numeric:tabular-nums}#dm-complexity .cx-tiles span{font-weight:600}
#dm-complexity small,#dm-complexity .cx-muted{font-size:12px;color:var(--text-secondary)}#dm-complexity small{display:block}
#dm-complexity .cx-grid{display:grid;grid-template-columns:minmax(160px,1fr) minmax(0,2fr);gap:12px}#dm-complexity .cx-grid>div{min-width:0}
#dm-complexity .cx-routines{display:grid;gap:5px;max-height:540px;overflow:auto}#dm-complexity .cx-routines button{border-left:4px solid var(--heat)}
#dm-complexity .cx-detail{border:1px solid var(--jelly-border);border-radius:9px;padding:12px;overflow-wrap:anywhere}
#dm-complexity .cx-metric{flex:1 1 90px;border:1px solid var(--jelly-border);padding:8px;border-radius:6px}#dm-complexity .cx-metric strong{font-size:20px}
#dm-complexity .cx-breakdown,#dm-complexity .cx-site{display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap;border-bottom:1px solid var(--jelly-border);padding:5px 0}
@media(max-width:760px){#dm-complexity .cx-grid{grid-template-columns:minmax(0,1fr)}#dm-complexity .cx-routines{max-height:280px}}
`;
