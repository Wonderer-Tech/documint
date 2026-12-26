import type { FlowReport } from "./d2Flows";

export function circularDependencyFragments(report:FlowReport|undefined,nonce:string){
  if(!report?.cycles)return {toc:"",markup:"",styles:"",script:""};
  const charts=report.charts.flatMap((c,index)=>c.cycleId!==undefined?[{id:c.cycleId,page:c.cyclePage??0,index}]:[]);
  const data=JSON.stringify({...report.cycles,charts}).replace(/</g,"\\u003c");
  return {toc:'<ul><li><a class="toc-link level-1" href="#dm-cycles"><span class="toc-text">Circular dependencies</span></a></li></ul>',
    markup:`<section id="dm-cycles" aria-label="Circular dependency detection">
      <h2>Circular dependencies</h2>
      <div class="cy-summary" data-cy="summary" role="status"></div>
      <div class="cy-controls"><input type="search" data-cy="search" aria-label="Find circular dependency" placeholder="Search files or imports…">
        <select data-cy="kind" aria-label="Filter cycle kind"><option value="">All circular components</option><option value="static">Static value-import cycle</option><option value="dynamic">Loader-dependent value cycle</option><option value="type-dependent">Type-dependent cycle</option><option value="inferred">Inferred cycle</option></select></div>
      <div class="cy-grid"><div><div data-cy="groups" class="cy-groups" role="group" aria-label="Circular components"></div>
        <div class="cy-controls"><button data-cy="gprev" type="button">Previous</button><span data-cy="gpage" role="status"></span><button data-cy="gnext" type="button">Next</button></div></div>
        <div class="cy-detail" data-cy="detail" aria-live="polite"></div></div>
      <div class="cy-coverage" data-cy="coverage"></div>
      <p class="cy-note">A circular component contains files that can reach one another via resolved source dependencies. It is not proof of execution order or a runtime failure. Type-only syntax, lazy loading, compiler options, conditional code and build aliases can change runtime behavior. Non-JS/TS links use the existing source resolver and are marked inferred. Only scanned files with resolved links are included.</p>
    </section>`,
    styles,script:`<script nonce="${nonce}" type="application/json" id="cy-data">${data}</script><script nonce="${nonce}">${circularDependencyScript}</script>`};
}

export const circularDependencyScript=String.raw`
(()=>{
  const root=document.getElementById('dm-cycles');if(!root)return;
  const {components,coverage,charts}=JSON.parse(document.getElementById('cy-data').textContent);
  const get=k=>root.querySelector('[data-cy="'+k+'"]');
  const make=(tag,text,p,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;p.appendChild(e);return e;};
  const button=(text,p,fn)=>{const b=make('button',text,p);b.type='button';b.onclick=fn;return b;};
  const labels={static:'Static value-import cycle',dynamic:'Loader-dependent value cycle','type-dependent':'Type-dependent cycle',inferred:'Inferred cycle'};
  const kinds={static:'Static import / re-export',type:'Explicit type dependency',dynamic:'Dynamic import',require:'CommonJS require',inferred:'Inferred source dependency'};
  const summary=get('summary'),groups=get('groups'),detail=get('detail'),search=get('search'),kind=get('kind');
  for(const [name,value] of [['Circular components',components.length],['Files in cycles',components.reduce((n,c)=>n+c.members.length,0)],['Cyclic links',components.reduce((n,c)=>n+c.edges.length,0)],['Static value-import cycles',components.filter(c=>c.kind==='static').length]]){
    const card=make('div',undefined,summary);make('strong',String(value),card);make('span',name,card);
  }
  const cover=get('coverage');make('h3','Source coverage',cover);
  make('p',coverage.astFiles+' JS/TS files analyzed by Babel · '+coverage.otherFiles+' other source files (existing resolver) · '+coverage.incompleteJsFiles+' incomplete JS/TS files excluded · '+coverage.resolvedEdges+' resolved unique links',cover);
  make('p',coverage.unresolvedRelative+' unresolved or ambiguous relative sites · '+coverage.nonRelative+' external or non-relative unresolved sites · '+coverage.unknownDynamic+' unknown dynamic targets · '+coverage.excludedRequire+' shadowed or unsafe require sites excluded',cover);
  let filtered=[],selected,groupPage=0,edgePage=0,sitePage=0,routePage=0,selectedEdge,route=[];const pageSize=20;
  function source(p,path,line){
    const parts=path.replace(/\\/g,'/').split('/');
    if(parts.some(s=>!s||s==='..'||s==='.')||/^[A-Za-z]:/.test(path))return;
    const a=make('a',path+':'+line+' ↗',p);a.href='../'+parts.map(encodeURIComponent).join('/')+'#L'+line;a.target='_blank';a.rel='noopener';
  }
  function refresh(){
    const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    filtered=components.filter(c=>(!kind.value||c.kind===kind.value)&&terms.every(t=>c.members.some(p=>p.toLowerCase().includes(t))||
      c.edges.some(e=>e.sites.some(s=>s.source.toLowerCase().includes(t)))));
    groupPage=0;selected=undefined;renderGroups();
  }
  function select(c){selected=c;selectedEdge=undefined;edgePage=sitePage=routePage=0;route=c?.witness||[];}
  function renderGroups(){
    groups.replaceChildren();const pages=Math.max(1,Math.ceil(filtered.length/pageSize));groupPage=Math.max(0,Math.min(groupPage,pages-1));
    const list=filtered.slice(groupPage*pageSize,(groupPage+1)*pageSize);if(!list.includes(selected))select(list[0]);
    get('gpage').textContent=filtered.length+' components · '+(groupPage+1)+' / '+pages;
    get('gprev').disabled=groupPage===0;get('gnext').disabled=groupPage+1>=pages;
    for(const c of list){
      const b=button(undefined,groups,()=>{select(c);renderGroups();});b.dataset.kind=c.kind;b.setAttribute('aria-pressed',String(c===selected));
      make('strong',c.members[0],b);make('small',c.members.length+' files · '+c.edges.length+' links · '+labels[c.kind],b);
    }
    renderDetail();
  }
  function pages(p,count,current,go,label){
    const total=Math.max(1,Math.ceil(count/pageSize)),row=make('div',undefined,p,'cy-controls');
    const prev=button('Previous '+label,row,()=>go(current-1));prev.disabled=current===0;
    make('span',(current+1)+' / '+total+' · '+count+' '+label,row);
    const next=button('Next '+label,row,()=>go(current+1));next.disabled=current+1>=total;
  }
  function edgeRoute(c,edge){
    if(edge.from===edge.to)return [edge.from,edge.to];
    const graph=new Map();
    for(const e of c.edges){if(!graph.has(e.from))graph.set(e.from,[]);graph.get(e.from).push(e.to);}
    const parent=new Map([[edge.to,null]]),q=[edge.to];
    for(let i=0;i<q.length;i++){
      const at=q[i];
      if(at===edge.from){const path=[];for(let n=at;n!==null;n=parent.get(n))path.push(n);return [edge.from,...path.reverse()];}
      for(const next of graph.get(at)||[])if(!parent.has(next)){parent.set(next,at);q.push(next);}
    }
    return [];
  }
  function renderDetail(){
    detail.replaceChildren();
    const c=selected;if(!c){make('p',components.length?'No matching circular components.':'No circular components detected in resolved source links.',detail);return;}
    make('h3',labels[c.kind],detail);make('p',c.members.length+' files · '+c.edges.length+' distinct links'+(c.hasTypeCycle?' · contains a type-only cycle':'')+(c.hasInferredEdges?' · includes inferred links':''),detail,'cy-note');
    const available=charts.filter(x=>x.id===c.id);
    if(available.length){
      const page=selectedEdge&&c.members.length<=24&&c.edges.length<=48?0:selectedEdge?Math.floor(c.edges.indexOf(selectedEdge)/20):0;
      const chart=available.find(x=>x.page===page);
      if(chart)button('Open D2 cycle graph'+(available.length>1?' · page '+(chart.page+1):''),detail,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:chart.index}})));
      else make('p','Selected D2 page unavailable; source evidence remains available.',detail,'cy-note');
    }else make('p','D2 layout unavailable; source evidence remains available.',detail,'cy-note');
    make('h4',selectedEdge?'Cycle through selected link':'Representative closed cycle',detail);
    const path=make('div',undefined,detail,'cy-path');
    for(const [i,name] of route.slice(routePage*pageSize,(routePage+1)*pageSize).entries()){
      if(i||routePage)make('span','→',path,'cy-arrow');
      const n=make('span',name,path,'cy-node');n.title=name;
    }
    if(route.length>pageSize)pages(detail,route.length,routePage,p=>{routePage=p;renderDetail();},'path nodes');
    if(selectedEdge)button('Show representative cycle',detail,()=>{selectedEdge=undefined;route=c.witness;routePage=sitePage=0;renderDetail();});
    make('h4','Internal dependency links',detail);
    const list=make('div',undefined,detail,'cy-links');
    for(const e of c.edges.slice(edgePage*pageSize,(edgePage+1)*pageSize)){
      const b=button(undefined,list,()=>{selectedEdge=e;route=edgeRoute(c,e);sitePage=routePage=0;renderDetail();});
      b.setAttribute('aria-pressed',String(selectedEdge===e));
      make('strong',e.from+' → '+e.to,b);make('small',[...new Set(e.sites.map(s=>kinds[s.kind]))].join(' · ')+' · '+e.sites.length+' sites',b);
    }
    if(c.edges.length>pageSize)pages(detail,c.edges.length,edgePage,p=>{edgePage=p;renderDetail();},'links');
    if(selectedEdge){
      make('h4','Import evidence',detail);
      for(const s of selectedEdge.sites.slice(sitePage*pageSize,(sitePage+1)*pageSize)){
        const row=make('div',undefined,detail,'cy-site');make('strong',kinds[s.kind]+' · '+s.source,row);
        source(row,selectedEdge.from,s.line);
        if(s.column)make('small','Column '+s.column,row);
      }
      if(selectedEdge.sites.length>pageSize)pages(detail,selectedEdge.sites.length,sitePage,p=>{sitePage=p;renderDetail();},'sites');
    }
  }
  search.oninput=kind.onchange=refresh;
  get('gprev').onclick=()=>{groupPage--;renderGroups();};get('gnext').onclick=()=>{groupPage++;renderGroups();};
  refresh();
})();
`;
const styles=String.raw`
#dm-cycles{margin:12px 0 28px;padding:16px;border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);color:var(--text-primary);font:13px/1.5 system-ui,sans-serif;min-width:0}
#dm-cycles .cy-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}
#dm-cycles .cy-summary>div,#dm-cycles .cy-detail,#dm-cycles .cy-coverage{border:1px solid var(--jelly-border);border-radius:10px;padding:10px;min-width:0}
#dm-cycles .cy-summary strong{display:block;font-size:22px}
#dm-cycles .cy-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
#dm-cycles input,#dm-cycles select,#dm-cycles button{min-width:0;max-width:100%;font:inherit;color:inherit;background:var(--bg-secondary);border:1px solid var(--jelly-border);border-radius:8px;padding:8px}
#dm-cycles input{flex:1 1 180px}
#dm-cycles button{text-align:left;cursor:pointer}
#dm-cycles button:disabled{opacity:.45;cursor:default}
#dm-cycles button[aria-pressed="true"]{outline:2px solid var(--accent,#60a5fa);outline-offset:-2px}
#dm-cycles button[data-kind="static"]{border-left:4px solid #e76c6c}
#dm-cycles button[data-kind="dynamic"]{border-left:4px solid #e6a54f}
#dm-cycles button[data-kind="type-dependent"]{border-left:4px solid #7ca5dc}
#dm-cycles .cy-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:12px}
#dm-cycles .cy-groups,#dm-cycles .cy-links{display:grid;gap:6px;max-height:400px;overflow:auto;padding:2px}
#dm-cycles .cy-groups button,#dm-cycles .cy-links button,#dm-cycles .cy-detail{overflow-wrap:anywhere;min-width:0}
#dm-cycles .cy-groups strong,#dm-cycles .cy-groups small,#dm-cycles .cy-links strong,#dm-cycles .cy-links small,#dm-cycles .cy-site>*{display:block}
#dm-cycles .cy-path{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
#dm-cycles .cy-node{padding:6px 9px;border:1px solid #d97070;border-radius:8px;max-width:100%;overflow-wrap:anywhere}
#dm-cycles .cy-arrow{color:#d97070}
#dm-cycles .cy-site{border-bottom:1px solid var(--jelly-border);padding:6px 0}
#dm-cycles .cy-coverage{margin-top:12px}
#dm-cycles .cy-note{color:var(--text-secondary);font-size:12px}
@media(max-width:720px){#dm-cycles .cy-grid{grid-template-columns:1fr}}
`;
