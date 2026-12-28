import type {FlowReport} from "./d2Flows";
export function coverageFragments(report:FlowReport|undefined,nonce:string){
  if(!report?.coverage)return {toc:"",markup:"",styles:"",script:""};
  const charts=report.charts.flatMap((c,index)=>c.coveragePath?[{path:c.coveragePath,page:c.coveragePage,index}]:[]);
  const data=JSON.stringify({...report.coverage,charts}).replace(/</g,"\\u003c");
  return {toc:'<ul><li><a class="toc-link level-1" href="#dm-coverage"><span class="toc-text">Test coverage mapping</span></a></li></ul>',
  markup:`<section id="dm-coverage" aria-label="Test coverage mapping"><h2>Test coverage mapping</h2>
    <div class="tc-summary" data-tc="summary" role="status"></div>
    <div class="tc-controls"><select data-tc="view" aria-label="Coverage report"></select><input type="search" data-tc="search" placeholder="Find source file or language…" aria-label="Find coverage file">
    <select data-tc="state" aria-label="Coverage status"><option value="">All states</option><option value="covered">Covered</option><option value="partial">Partial</option><option value="uncovered">Uncovered</option><option value="unknown">Unknown</option><option value="stale">Stale</option><option value="incompatible">Incompatible</option></select></div>
    <div class="tc-grid"><div><div data-tc="files" class="tc-tiles" aria-label="File coverage heatmap"></div><div class="tc-controls"><button type="button" data-tc="prev">Previous</button><span data-tc="page" role="status"></span><button type="button" data-tc="next">Next</button></div></div><div class="tc-detail" data-tc="detail" aria-live="polite"></div></div>
    <details><summary>Coverage report evidence</summary><div data-tc="artifacts"></div></details>
    <p class="tc-note">Measured coverage is not a guarantee of correctness. Missing instrumentation is unknown, not uncovered. Routine coverage uses measured sites within parsed source ranges; nested routines may share sites. Combined reports use a measured-site union, not summed executions; native branch/function totals may be incomplete. Go blocks are not line coverage. Freshness uses source/report modification times when available, not a source hash; reports must correspond to this source revision. DocuMint does not run tests or call AI to produce this view.</p></section>`,
  styles,script:`<script nonce="${nonce}" type="application/json" id="tc-data">${data}</script><script nonce="${nonce}">${coverageScript}</script>`};
}
export const coverageScript=String.raw`
(()=>{
const root=document.getElementById('dm-coverage');if(!root)return;
const data=JSON.parse(document.getElementById('tc-data').textContent),get=k=>root.querySelector('[data-tc="'+k+'"]');
const make=(tag,text,parent,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent.appendChild(e);return e;};
const button=(text,parent,fn)=>{const e=make('button',text,parent);e.type='button';e.onclick=fn;return e;};
const metric=m=>m&&m.total?((100*m.hit/m.total).toFixed(1)+'% · '+m.hit+'/'+m.total):'Unknown';
const label=s=>({covered:'Covered',partial:'Partial',uncovered:'Uncovered',unknown:'Unknown',stale:'Stale',incompatible:'Incompatible'}[s]||s);
const view=get('view'),search=get('search'),state=get('state'),files=get('files'),detail=get('detail');
for(const v of data.views){const o=make('option',v.label,view);o.value=v.id;}
const artifacts=get('artifacts');
if(!data.artifacts.length)make('p','No coverage report discovered. Generate LCOV, Istanbul JSON, Cobertura, JaCoCo, or a Go coverprofile. Use documint.coverageReportPaths for reports outside the default discovery patterns.',artifacts);
for(const a of data.artifacts){const d=make('div',undefined,artifacts,'tc-artifact');make('strong',a.path,d);make('p',a.state==='parsed'?a.format+' · '+a.mapped+' mapped · '+a.unmatched+' unmatched · '+a.ambiguous+' ambiguous':a.reason,d);}
if(data.truncated)make('p','Coverage discovery or reading was limited; evidence may be incomplete.',artifacts);
let rows=[],selected,page=0,routinePage=0,pointPage=0,pointFilter='';
const current=()=>data.views.find(v=>v.id===view.value)||data.views[0];
function source(parent,path,line,text){const p=path.replace(/\\/g,'/').split('/');if(p.some(s=>!s||s==='.'||s==='..')||/^[A-Za-z]:/.test(path))return;const a=make('a',text||path+':'+line,parent);a.href='../'+p.map(encodeURIComponent).join('/')+'#L'+line;a.target='_blank';a.rel='noopener';}
function refresh(){
  const v=current(),s=v.summary,summary=get('summary');summary.replaceChildren();
  function card(title,value){const d=make('div',undefined,summary);make('strong',value,d);make('small',title,d);}
  card('Measured files',s.measured+' / '+v.files.length);card('Line coverage',metric(s.line));card('Go block coverage',metric(s.block));card('Go statement coverage',metric(s.statements));
  card('Reported branch coverage · '+s.branchFiles+' files',metric(s.branches));card('Reported function coverage · '+s.functionFiles+' files',metric(s.functions));card('Unknown / stale / incompatible',s.unknown+' / '+s.stale+' / '+s.incompatible);
  if(!s.measured)make('p','No measured sites mapped to the current source. Coverage is unknown, not 0%.',summary,'tc-note');
  const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  rows=v.files.filter(f=>(!state.value||f.state===state.value)&&terms.every(t=>(f.path+' '+f.language).toLowerCase().includes(t))).sort((a,b)=>{const rank={uncovered:0,partial:1,covered:2,stale:3,incompatible:4,unknown:5};return rank[a.state]-rank[b.state]||a.path.localeCompare(b.path);});
  page=0;selected=undefined;render();
}
function render(){
  files.replaceChildren();const size=24,pages=Math.max(1,Math.ceil(rows.length/size));page=Math.max(0,Math.min(page,pages-1));const slice=rows.slice(page*size,(page+1)*size);
  if(!slice.includes(selected)){selected=slice[0];routinePage=pointPage=0;pointFilter='';}
  for(const f of slice){const b=button(undefined,files,()=>{selected=f;routinePage=pointPage=0;pointFilter='';render();});b.dataset.state=f.state;b.setAttribute('aria-pressed',String(f===selected));make('strong',f.path,b);make('small',label(f.state)+' · '+metric(f.metric)+(f.unit?' '+f.unit+'s':''),b);if(f.metric.total){const bar=make('progress',undefined,b);bar.max=f.metric.total;bar.value=f.metric.hit;bar.setAttribute('aria-label','Measured sites covered');}}
  get('page').textContent=rows.length+' files · '+(page+1)+' / '+pages;get('prev').disabled=page===0;get('next').disabled=page+1>=pages;renderDetail();
}
function pager(parent,count,size,value,set){const pages=Math.max(1,Math.ceil(count/size));if(pages===1)return;const div=make('div',undefined,parent,'tc-controls');const p=button('Previous',div,()=>{set(value-1);renderDetail();});p.disabled=value===0;make('span',(value+1)+' / '+pages,div);const n=button('Next',div,()=>{set(value+1);renderDetail();});n.disabled=value+1>=pages;}
function renderDetail(){
  detail.replaceChildren();const f=selected;if(!f){make('p','No matching source files.',detail);return;}
  make('h3',f.path,detail);make('strong',label(f.state)+' · '+metric(f.metric)+(f.unit?' '+f.unit+'s':''),detail);source(detail,f.path,1,'Open source ↗');
  if(f.reason)make('p',f.reason,detail,'tc-note');if(f.reports.length)make('p','Reports: '+f.reports.join(' · '),detail,'tc-note');
  if(f.branches)make('p','Native branches: '+metric(f.branches),detail);if(f.functions)make('p','Native functions: '+metric(f.functions),detail);if(f.statements)make('p','Go statements: '+metric(f.statements),detail);
  if(current().id==='combined'){const charts=data.charts.filter(c=>c.path===f.path);for(const c of charts)button('D2 coverage graph '+((c.page||0)+1),detail,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:c.index}})));}
  make('h4','Function / routine coverage',detail);if(!f.routines.length)make('p','No parsed routine ranges.',detail);
  const routineList=make('div',undefined,detail,'tc-rows');
  for(const r of f.routines.slice(routinePage*12,(routinePage+1)*12)){const d=make('div',undefined,routineList,'tc-row');d.dataset.state=r.state;source(d,f.path,r.line,r.name+' · '+r.line+(r.endLine?'–'+r.endLine:''));make('span',label(r.state)+' · '+metric(r.metric),d);}
  pager(detail,f.routines.length,12,routinePage,n=>routinePage=n);if(f.omittedRoutines)make('p',f.omittedRoutines+' source-analysis routines omitted.',detail,'tc-note');
  make('h4','Measured '+(f.unit==='block'?'blocks':'lines'),detail);const filter=make('select',undefined,detail);filter.setAttribute('aria-label','Measured site status');
  for(const [v,t] of [['','All sites'],['covered','Covered'],['uncovered','Uncovered']]){const o=make('option',t,filter);o.value=v;}filter.value=pointFilter;filter.onchange=()=>{pointFilter=filter.value;pointPage=0;renderDetail();};
  const points=f.points.filter(p=>!pointFilter||(p.hits>0?'covered':'uncovered')===pointFilter);const list=make('div',undefined,detail,'tc-rows');
  for(const p of points.slice(pointPage*24,(pointPage+1)*24)){const d=make('div',undefined,list,'tc-row');d.dataset.state=p.hits>0?'covered':'uncovered';source(d,f.path,p.line,f.unit==='block'?p.line+':'+p.column+'–'+p.endLine+':'+p.endColumn:'Line '+p.line);make('span',p.hits>0?'Covered · '+p.hits+' reported count':'Uncovered · 0 recorded count',d);}
  if(!points.length)make('p','No retained measured sites match.',detail);pager(detail,points.length,24,pointPage,n=>pointPage=n);if(f.omittedPoints)make('p',f.omittedPoints+' measured sites omitted from detail; totals include them.',detail,'tc-note');
}
view.onchange=state.onchange=search.oninput=refresh;get('prev').onclick=()=>{page--;render();};get('next').onclick=()=>{page++;render();};refresh();
})();`;
const styles=`
#dm-coverage{margin:2rem 0}.tc-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}.tc-summary>div,.tc-detail,.tc-artifact{border:1px solid var(--border-color,#7775);border-radius:8px;padding:12px}.tc-summary strong,.tc-summary small,.tc-tiles strong,.tc-tiles small{display:block;overflow-wrap:anywhere}.tc-summary strong{font-size:1.3em}.tc-controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:12px 0}.tc-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:12px}.tc-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:7px}#dm-coverage .tc-tiles button{text-align:left;min-width:0;padding:10px;border:1px solid var(--border-color,#7775);border-left:5px solid #888;border-radius:6px;background:transparent;color:inherit}#dm-coverage .tc-tiles button[aria-pressed=true]{outline:2px solid #5099f0}.tc-tiles progress{width:100%;height:8px;accent-color:#24965e}#dm-coverage .tc-tiles [data-state=covered],.tc-row[data-state=covered]{border-left-color:#24965e}#dm-coverage .tc-tiles [data-state=partial],.tc-row[data-state=partial]{border-left-color:#d39b28}#dm-coverage .tc-tiles [data-state=uncovered],.tc-row[data-state=uncovered]{border-left-color:#d65b60}#dm-coverage .tc-tiles [data-state=stale],#dm-coverage .tc-tiles [data-state=incompatible]{border-left-color:#9d72ce}.tc-row{display:flex;justify-content:space-between;gap:10px;border-left:4px solid #888;padding:6px 8px;margin:4px 0;overflow-wrap:anywhere;font-size:.9em}.tc-detail{min-width:0;overflow-wrap:anywhere}.tc-detail>a{display:block}.tc-note{font-size:.9em;opacity:.85}.tc-artifact{margin:6px 0}.tc-artifact p{margin:3px 0}#dm-coverage button,#dm-coverage select,#dm-coverage input{font:inherit;color:inherit;background:var(--bg-color,transparent);border:1px solid var(--border-color,#888);border-radius:5px;padding:5px 8px}#dm-coverage button:not(:disabled){cursor:pointer}@media(max-width:800px){.tc-grid{grid-template-columns:1fr}}`;
