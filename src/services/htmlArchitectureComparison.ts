import type {FlowReport} from "./d2Flows";
export function architectureFragments(report:FlowReport|undefined,nonce:string){
 if(!report?.architectureComparison)return {toc:"",markup:"",styles:"",script:""};
 const charts=report.charts.flatMap((c,index)=>c.comparisonSide?[{side:c.comparisonSide,page:c.comparisonPage,index}]:[]);
 const data=JSON.stringify({...report.architectureComparison,charts}).replace(/</g,"\\u003c");
 return {toc:'<ul><li><a class="toc-link level-1" href="#dm-architecture-compare"><span class="toc-text">Architecture comparison</span></a></li></ul>',
  markup:`<section id="dm-architecture-compare" aria-label="Architecture comparison">
  <h2>Architecture comparison</h2><div data-ac="revisions" class="ac-revisions"></div><div data-ac="notice" role="status"></div>
  <div data-ac="body">
  <div class="ac-summary" data-ac="summary" aria-label="Baseline and target structural metrics"></div>
  <div class="ac-graphs" data-ac="graphs" aria-label="Baseline and target diagrams"></div>
  <div class="ac-controls"><input type="search" data-ac="search" placeholder="Search paths, symbols, or dependencies…" aria-label="Search architectural changes"><select data-ac="kind" aria-label="Change category"><option value="">All categories</option></select><select data-ac="state" aria-label="Change type"><option value="">All changes</option><option value="added">Added</option><option value="removed">Removed</option><option value="changed">Changed</option><option value="renamed">Renamed</option></select></div>
  <div class="ac-grid"><div><div data-ac="list" class="ac-list" role="group" aria-label="Structural changes"></div><div class="ac-controls"><button data-ac="prev" type="button">Previous</button><span data-ac="page" role="status"></span><button data-ac="next" type="button">Next</button></div></div><div class="ac-detail" data-ac="detail" aria-live="polite"></div></div>
  <details><summary>Analysis coverage and limitations</summary><div data-ac="limitations"></div></details>
  </div><p class="ac-note">Compare locally available commit IDs, branches or tags with the VS Code settings <code>documint.architectureBaseRef</code> and <code>documint.architectureTargetRef</code>, then regenerate. By default the baseline is the target's first parent and the target is HEAD. Git History provides recent commit IDs. Historical evidence refers to pinned snapshots, not the current working tree.</p>
  </section>`,
 styles,script:`<script nonce="${nonce}" type="application/json" id="ac-data">${data}</script><script nonce="${nonce}">${architectureScript}</script>`};
}
export const architectureScript=String.raw`
(()=>{
 const root=document.getElementById('dm-architecture-compare');if(!root)return;
 const data=JSON.parse(document.getElementById('ac-data').textContent),get=k=>root.querySelector('[data-ac="'+k+'"]');
 const make=(tag,text,p,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;p.appendChild(el);return el;};
 const button=(text,p,fn)=>{const b=make('button',text,p);b.type='button';b.onclick=fn;return b;};
 for(const [name,id] of [['Baseline',data.base],['Target',data.head]]){const e=make('div',undefined,get('revisions'));make('small',name,e);make('strong',id||'Unavailable',e);}
 if(data.state!=='available'){make('p',data.reason||'No two local revisions are available.',get('notice'));get('body').hidden=true;return;}
 const names={'module':'Modules','file':'Source files','import':'Resolved file dependencies','module-link':'Cross-module links','external':'Observed external packages','symbol':'Declarations','call':'Resolved JS/TS calls','entry':'Entry candidates'};
 const stateLabel={added:'Added',removed:'Removed',changed:'Changed',renamed:'Renamed'};
 const search=get('search'),kind=get('kind'),state=get('state'),list=get('list'),detail=get('detail');
 const scope=(data.prefix?'Workspace subfolder '+data.prefix+' · ':'')+(data.scope.length?'Selected paths: '+data.scope.join(', '):'Workspace source scope');
 make('p',scope,get('notice'));
 if(data.omitted.length||data.syntaxUnavailable.length||data.omittedRows)make('p','Some evidence was excluded or unavailable. Review analysis coverage below before interpreting the totals.',get('notice'),'ac-note');
 for(const [k,m] of Object.entries(data.metrics)){
  const option=make('option',names[k],kind);option.value=k;
  const card=button(undefined,get('summary'),()=>{kind.value=k;state.value='';refresh();});card.className='ac-metric';
  make('strong',names[k],card);
  const max=Math.max(m.before,m.after,1);
  for(const [side,value] of [['Before',m.before],['After',m.after]]){const row=make('div',undefined,card,'ac-bar');make('span',side+' '+value,row);const bar=make('progress',undefined,row);bar.max=max;bar.value=value;bar.setAttribute('aria-label',side+' '+names[k]);}
  const diff=make('div',undefined,card,'ac-changes');
  for(const s of ['added','removed','changed','renamed'])if(m[s]){const e=make('span',stateLabel[s]+' '+m[s],diff);e.dataset.state=s;}
  if(!m.added&&!m.removed&&!m.changed&&!m.renamed)make('small','No structural delta',diff);
 }
 for(const [side,title] of [['before','Baseline module graph'],['after','Target module graph']]){
  const panel=make('div',undefined,get('graphs'));make('h3',title,panel);
  const links=data.charts.filter(c=>c.side===side);
  if(!links.length){make('p','No retained D2 diagram for this snapshot.',panel);continue;}
  const picker=make('select',undefined,panel);picker.setAttribute('aria-label',title+' page');
  for(const link of links){const o=make('option','Page '+(link.page+1),picker);o.value=String(link.index);}picker.value=String(links[0].index);
  button('Open D2 graph',panel,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:Number(picker.value)}})));
 }
 const limits=get('limitations');make('p','Only tracked supported source files from the two local Git snapshots are analyzed. File changes use blob identity; Git rename detection is similarity-based. Symbol identity uses path, kind, scope and name; ambiguous identities are excluded rather than guessed. Declaration changes compare normalized analyzer signatures and export status, not runtime behavior. Call changes compare resolved JS/TS caller/callee pairs and observed site counts. Other languages use the existing source analyzer for structure and import evidence. Unresolved calls are not inferred. Entry points are source-derived candidates. Module names use DocuMint directory grouping. Package imports are not a lockfile dependency/version audit.',limits);
 make('p','Unresolved JS/TS calls: '+data.unresolvedBefore+' baseline / '+data.unresolvedAfter+' target. Ambiguous declarations: '+data.ambiguousSymbols+'; ambiguous callable identities: '+data.ambiguousCalls+'.',limits);
 if(data.omitted.length)make('p','Excluded from both snapshots ('+data.omitted.length+' paths): '+data.omitted.join(', '),limits);
 if(data.syntaxUnavailable.length)make('p','Unavailable JS/TS lexical analysis ('+data.syntaxUnavailable.length+' paths): '+data.syntaxUnavailable.join(', '),limits);
 if(data.omittedRows)make('p',data.omittedRows+' structural changes omitted from the list; summary counts include them.',limits);
 if(data.topology.omittedLinks||data.topology.omittedModules)make('p','D2 preview omitted '+data.topology.omittedLinks+' links and '+data.topology.omittedModules+' module entries. Summary counts retain all analyzed evidence.',limits);
 let rows=[],page=0,selected;
 function refresh(){
  const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  rows=data.rows.filter(r=>(!kind.value||r.kind===kind.value)&&(!state.value||r.state===state.value)&&terms.every(t=>(r.label+' '+(r.before?.path||'')+' '+(r.after?.path||'')+' '+names[r.kind]).toLowerCase().includes(t)));
  page=0;selected=undefined;render();
 }
 function render(){
  list.replaceChildren();const size=25,pages=Math.max(1,Math.ceil(rows.length/size));page=Math.max(0,Math.min(page,pages-1));const slice=rows.slice(page*size,(page+1)*size);if(!slice.includes(selected))selected=slice[0];
  for(const r of slice){const b=button(undefined,list,()=>{selected=r;render();});b.dataset.state=r.state;b.setAttribute('aria-pressed',String(r===selected));make('strong',r.label,b);make('small',names[r.kind]+' · '+stateLabel[r.state],b);}
  get('page').textContent=rows.length+' changes · '+(page+1)+' / '+pages;get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
  detail.replaceChildren();if(!selected){make('p','No retained changes match these filters.',detail);return;}
  make('h3',selected.label,detail);make('strong',stateLabel[selected.state]+' · '+names[selected.kind],detail);
  const grid=make('div',undefined,detail,'ac-revisions');
  for(const [side,title,id] of [['before','Baseline',data.base],['after','Target',data.head]]){
   const d=make('div',undefined,grid),v=selected[side];make('small',title+' · '+id.slice(0,12),d);
   if(!v){make('p','Not present in this analyzed snapshot',d);continue;}
   if(v.path)make('strong',v.path+(v.line?':'+v.line:''),d);
   if(v.detail)make('p',v.detail,d);
  }
  if(selected.kind==='symbol'&&selected.state==='changed')make('p','Declaration signature or export status differs; historical signature text is intentionally not embedded.',detail,'ac-note');
  if(selected.kind==='file'&&selected.state==='changed')make('p','Git blob content differs. See the structural categories for analyzed changes.',detail,'ac-note');
 }
 search.oninput=kind.onchange=state.onchange=refresh;get('prev').onclick=()=>{page--;render();};get('next').onclick=()=>{page++;render();};refresh();
})();`;
const styles=`
#dm-architecture-compare{margin:2rem 0}.ac-revisions,.ac-graphs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:10px 0}.ac-revisions>div,.ac-graphs>div,.ac-detail,.ac-summary>button{border:1px solid var(--border-color,#7775);border-radius:8px;padding:12px;min-width:0;overflow-wrap:anywhere}.ac-revisions strong,.ac-revisions small,.ac-list strong,.ac-list small{display:block;overflow-wrap:anywhere}.ac-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin:12px 0}.ac-summary>button{text-align:left;color:inherit;background:transparent}.ac-bar{display:grid;grid-template-columns:70px minmax(0,1fr);gap:6px;align-items:center;font-size:.85em;margin:4px 0}.ac-bar progress{width:100%;height:9px;accent-color:#5296ce}.ac-bar:nth-of-type(2) progress{accent-color:#7a9b78}.ac-changes{display:flex;flex-wrap:wrap;gap:6px;font-size:.85em}.ac-changes [data-state=added]{color:#339c6d}.ac-changes [data-state=removed]{color:#df666a}.ac-changes [data-state=changed]{color:#c39238}.ac-changes [data-state=renamed]{color:#9874d2}.ac-controls{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}.ac-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}.ac-list{display:grid;gap:5px}#dm-architecture-compare button,#dm-architecture-compare input,#dm-architecture-compare select{font:inherit;color:inherit;background:var(--bg-color,transparent);border:1px solid var(--border-color,#7775);border-radius:6px;padding:6px 9px}#dm-architecture-compare button:not(:disabled){cursor:pointer}#dm-architecture-compare .ac-list button{text-align:left;border-left:5px solid #888}#dm-architecture-compare .ac-list [data-state=added]{border-left-color:#339c6d}#dm-architecture-compare .ac-list [data-state=removed]{border-left-color:#df666a}#dm-architecture-compare .ac-list [data-state=changed]{border-left-color:#c39238}#dm-architecture-compare .ac-list [data-state=renamed]{border-left-color:#9874d2}#dm-architecture-compare .ac-list [aria-pressed=true]{outline:2px solid #5099f0}.ac-note{font-size:.9em;opacity:.85}@media(max-width:800px){.ac-grid,.ac-revisions,.ac-graphs{grid-template-columns:1fr}}
`;
