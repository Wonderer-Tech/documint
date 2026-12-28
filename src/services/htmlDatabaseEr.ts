import type { FlowReport } from "./d2Flows";
export function databaseErFragments(report:FlowReport|undefined,nonce:string){
  const model=report?.database;
  if(!model||(!model.entities.length&&!model.unavailableFiles.length&&!model.limitations.length&&!model.unresolvedAlters))return {toc:"",markup:"",styles:"",script:""};
  const charts=report!.charts.flatMap((c,index)=>c.group==="Database ER"?[{index,title:c.title,nodes:c.nodes.map(n=>n.entityId),edges:c.edges,layout:report!.layouts[c.layout]}]:[]);
  const data=JSON.stringify({...model,charts}).replace(/</g,"\\u003c");
  return {toc:'<ul><li><a class="toc-link level-1" href="#dm-er"><span class="toc-text">Database ER diagram</span></a></li></ul>',styles,
    markup:`<section id="dm-er" aria-label="Database entity relationship explorer">
      <div class="er-head"><h2>Database ER diagram</h2><span data-er="count" role="status"></span></div>
      <div class="er-head"><label>Diagram <select data-er="diagram" aria-label="Choose ER diagram"></select></label><button type="button" data-er="flow">Open D2 flow</button></div>
      <div class="er-graph"><svg data-er="canvas" role="group" aria-label="Entity relationship diagram"><defs><marker id="er-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="currentColor"/></marker></defs><g data-er="scene"></g></svg></div>
      <div class="er-head er-legend"><span>PK – Primary key</span><span>FK – Declared foreign key</span><span>UQ – Unique constraint</span><span>Arrow: referencing → referenced entity</span></div>
      <div class="er-head"><input data-er="search" type="search" aria-label="Search database entities" placeholder="Search entities, fields or files…"><select data-er="format" aria-label="Filter data source"><option value="">All formats</option></select></div>
      <div class="er-grid"><div><div data-er="list" class="er-list" role="group" aria-label="Entities"></div><div class="er-head"><button data-er="prev" type="button">Previous</button><span data-er="page"></span><button data-er="next" type="button">Next</button></div></div><div data-er="detail" class="er-detail" aria-live="polite"></div></div>
      <div data-er="warnings" class="er-muted"></div>
      <p class="er-muted">Static declarations, not a live database or replayed migration state. Unresolved edges are listed, not drawn as established relationships. References are not runtime integrity guarantees.</p>
    </section>`,
    script:`<script nonce="${nonce}" type="application/json" id="er-data">${data}</script><script nonce="${nonce}">${databaseErScript}</script>`};
}
export const databaseErScript=String.raw`
(()=>{
  const root=document.getElementById('dm-er');if(!root)return;
  const {entities,relationships,charts,limitations,unavailableFiles,unresolvedAlters}=JSON.parse(document.getElementById('er-data').textContent);
  const get=n=>root.querySelector('[data-er="'+n+'"]'), byId=new Map(entities.map(e=>[e.id,e]));
  const incident=new Map(), pagesById=new Map();
  for(const r of relationships)for(const id of new Set([r.from,r.to].filter(Boolean))){if(!incident.has(id))incident.set(id,[]);incident.get(id).push(r);}
  charts.forEach((c,i)=>c.nodes.forEach(id=>{if(!pagesById.has(id))pagesById.set(id,[]);pagesById.get(id).push(i);}));
  const list=get('list'),detail=get('detail'),search=get('search'),format=get('format'),diagram=get('diagram'),scene=get('scene'),canvas=get('canvas');
  let selected,filtered=[],page=0,graph=0;
  const make=(tag,text,parent,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent.appendChild(e);return e;};
  const button=(text,parent,action)=>{const e=make('button',text,parent);e.type='button';e.onclick=action;return e;};
  function source(parent,site){
    const path=site.file.replace(/\\/g,'/'),parts=path.split('/');
    if(parts.some(p=>!p||p==='.'||p==='..')||/^[A-Za-z]:/.test(path))return;
    const e=make('a',path+':'+site.line+' ↗',parent);e.href='../'+parts.map(encodeURIComponent).join('/')+'#L'+site.line;e.target='_blank';e.rel='noopener';
  }
  function svg(tag,attrs,parent,text){const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;parent.appendChild(e);return e;}
  function tags(e,f){return [e.keys.some(k=>k.kind==='PK'&&k.fields.includes(f))?'PK':'',e.references.some(r=>r.kind==='foreign key'&&r.fields.includes(f))?'FK':'',e.keys.some(k=>k.kind==='UNIQUE'&&k.fields.includes(f))?'UQ':''].filter(Boolean).join(' · ');}
  function showGraph(){
    scene.replaceChildren();const c=charts[graph];get('flow').disabled=!c;diagram.disabled=!charts.length;
    if(!c){canvas.setAttribute('viewBox','0 0 700 110');svg('text',{x:350,y:55,'text-anchor':'middle'},scene,'D2 layout unavailable; inspect entity details below.');return;}
    diagram.value=String(graph);
    const points=[...c.layout.positions.flatMap(p=>[p,{x:p.x+184,y:p.y+72}]),...c.layout.routes.flat()];
    const minX=Math.min(...points.map(p=>p.x))-25,minY=Math.min(...points.map(p=>p.y))-30;
    const w=Math.max(...points.map(p=>p.x))-minX+25,h=Math.max(...points.map(p=>p.y))-minY+35;
    canvas.setAttribute('viewBox',[minX,minY,w,h].join(' '));canvas.setAttribute('width',String(Math.max(650,w)));canvas.setAttribute('height',String(Math.max(220,h)));
    c.layout.routes.forEach((route,i)=>{
      const curve=route.length>3&&(route.length-1)%3===0;
      const d=route.map((p,j)=>(j===0?'M':curve?(j===1?'C':''):'L')+p.x+' '+p.y).join(' ');
      const e=svg('path',{d,class:'er-edge','marker-end':'url(#er-arrow)'},scene);
      svg('title',{},e,c.edges[i].label);const p=e.getPointAtLength(e.getTotalLength()/2);
      svg('text',{x:p.x,y:p.y-6,'text-anchor':'middle',class:'er-edge-label'},scene,c.edges[i].label.slice(0,42));
    });
    c.nodes.forEach((id,i)=>{
      const e=byId.get(id),p=c.layout.positions[i];if(!e||!p)return;
      const g=svg('g',{transform:'translate('+p.x+' '+p.y+')',role:'button',tabindex:0,'aria-label':e.name,'aria-pressed':String(selected===e),class:'er-node'},scene);
      svg('title',{},g,e.name+' · '+e.site.file+':'+e.site.line);
      svg('rect',{width:184,height:72,rx:9},g);
      svg('text',{x:10,y:18,class:'er-node-kind'},g,e.format+' · '+e.fields.length+' fields');
      svg('text',{x:10,y:38,class:'er-node-title'},g,e.name.length>22?e.name.slice(0,21)+'…':e.name);
      const keys=e.fields.filter(f=>tags(e,f.name)).map(f=>tags(e,f.name)+' '+f.name).join(', ');
      svg('text',{x:10,y:57,class:'er-node-kind'},g,keys.length>25?keys.slice(0,24)+'…':keys||'No explicit key evidence');
      g.onclick=()=>choose(e,true);g.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();g.onclick();}};
    });
  }
  function renderDetail(){
    detail.replaceChildren();if(!selected){make('p','No matching database entities.',detail);return;}
    const e=selected;make('h3',e.name+' · '+e.format,detail);source(detail,e.site);
    const pages=pagesById.get(e.id)||[];
    if(pages.length>1){const row=make('div',undefined,detail,'er-head');for(const p of pages)button('Diagram '+(p+1),row,()=>{graph=p;showGraph();});}
    make('h4','Columns / fields',detail);
    if(!e.fields.length)make('p','No supported field declarations found.',detail,'er-muted');
    else {
      const table=make('table',undefined,detail),thead=make('thead',undefined,table),head=make('tr',undefined,thead);
      for(const t of ['Field','Type','Key','Nullability','Source'])make('th',t,head);
      const body=make('tbody',undefined,table);
      for(const f of e.fields){const row=make('tr',undefined,body);make('td',f.name+(f.storageName?' → '+f.storageName:''),row);make('td',f.type||'Unknown',row);make('td',tags(e,f.name)||'—',row);make('td',f.nullable===false?'Not nullable':f.nullable===true?'Nullable':'Unknown',row);source(make('td',undefined,row),{file:f.file??e.site.file,line:f.line});}
    }
    if(e.keys.length){make('h4','Declared key constraints',detail);for(const k of e.keys){const p=make('p',k.kind+' ('+k.fields.join(', ')+') ',detail);source(p,k.site);}}
    make('h4','Relationships',detail);
    const edges=incident.get(e.id)||[];
    if(!edges.length)make('p','No explicit relationships found.',detail,'er-muted');
    for(const r of edges){
      const row=make('div',undefined,detail,'er-relation'),from=byId.get(r.from),to=byId.get(r.to);
      make('strong',(from?.name||'?')+' ('+r.fields.join(', ')+') → '+(to?.name||r.target)+(r.targetFields.length?' ('+r.targetFields.join(', ')+')':''),row);
      make('p',r.kind+' · '+r.status+' · '+r.cardinality,row,'er-muted');source(row,r.site);
      const peer=r.from===e.id?to:from;if(peer&&peer!==e)button('Inspect '+peer.name,row,()=>choose(peer,false));
    }
  }
  function renderList(){
    list.replaceChildren();const pages=Math.max(1,Math.ceil(filtered.length/20));page=Math.min(Math.max(0,page),pages-1);
    get('page').textContent=(page+1)+' / '+pages;get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
    const slice=filtered.slice(page*20,page*20+20);if(!slice.includes(selected))selected=slice[0];
    for(const e of slice){const b=button(e.name+' · '+e.format,list,()=>choose(e,false));b.setAttribute('aria-pressed',String(selected===e));make('small',e.site.file+':'+e.site.line,b);}
    renderDetail();
  }
  function refresh(keep=false){
    const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    filtered=entities.filter(e=>(!format.value||e.format===format.value)&&terms.every(t=>[e.name,e.site.file,e.format,...e.fields.map(f=>f.name+' '+(f.storageName||'')+' '+(f.type||''))].join(' ').toLowerCase().includes(t)));
    page=keep&&filtered.includes(selected)?Math.floor(filtered.indexOf(selected)/20):0;
    renderList();const p=pagesById.get(selected?.id);if(p&&!p.includes(graph))graph=p[0];showGraph();
  }
  function choose(e,fromGraph){
    selected=e;if(!filtered.includes(e)){search.value='';format.value='';refresh(true);}else{page=Math.floor(filtered.indexOf(e)/20);renderList();}
    const p=pagesById.get(e.id);if(!fromGraph&&p&&!p.includes(graph))graph=p[0];showGraph();
  }
  for(const f of [...new Set(entities.map(e=>e.format))]){const opt=make('option',f,format);opt.value=f;}
  charts.forEach((c,i)=>{const opt=make('option',c.title,diagram);opt.value=String(i);});
  diagram.onchange=()=>{graph=Number(diagram.value);const e=byId.get(charts[graph]?.nodes[0]);if(e)choose(e,true);else showGraph();};
  get('flow').onclick=()=>{const c=charts[graph];if(c)document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:c.index}}));};
  get('prev').onclick=()=>{page--;renderList();const p=pagesById.get(selected?.id);if(p)graph=p[0];showGraph();};get('next').onclick=()=>{page++;renderList();const p=pagesById.get(selected?.id);if(p)graph=p[0];showGraph();};
  search.oninput=()=>refresh();format.onchange=()=>refresh();
  get('count').textContent=entities.length+' entities · '+relationships.filter(r=>r.status==='resolved').length+' resolved · '+relationships.filter(r=>r.status!=='resolved').length+' unresolved';
  const w=get('warnings');
  if(unresolvedAlters)make('p',unresolvedAlters+' ALTER constraint group(s) could not be attached unambiguously.',w);
  for(const f of unavailableFiles)make('p','Could not parse '+f,w);
  for(const s of limitations){const p=make('p','Migration operation not replayed: ',w);source(p,s);}
  refresh();
})();
`;
const styles=String.raw`
#dm-er{margin:12px 0 28px;padding:16px;border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);color:var(--text-primary);font:13px/1.5 system-ui,sans-serif}
#dm-er .er-head{display:flex;flex-wrap:wrap;align-items:center;gap:9px;margin:8px 0}
#dm-er h2{font-size:17px;margin:0 auto 0 0;padding:0;border:0;background:none}#dm-er h3,#dm-er h4{font-size:14px;margin:8px 0;padding:0;background:none;border:0}
#dm-er :is(button,input,select){font:inherit;color:inherit;background:var(--bg-secondary);border:1px solid var(--jelly-border);border-radius:8px;padding:7px 10px;max-width:100%;min-width:0}
#dm-er input{flex:1 1 220px}#dm-er button{cursor:pointer}#dm-er button:disabled{opacity:.45}#dm-er button[aria-pressed=true],#dm-er button:hover:not(:disabled){border-color:var(--accent)}
#dm-er .er-graph{overflow:auto;max-height:560px;border:1px solid var(--jelly-border);border-radius:10px;background:var(--bg-secondary)}
#dm-er svg{display:block;min-width:100%;color:var(--text-secondary)}#dm-er svg text{fill:var(--text-primary);font-size:12px;pointer-events:none}#dm-er .er-edge{fill:none;stroke:var(--text-secondary);stroke-width:1.6}#dm-er .er-edge-label{font-size:10px;paint-order:stroke;stroke:var(--bg-secondary);stroke-width:3px}
#dm-er .er-node{cursor:pointer}#dm-er .er-node rect{fill:var(--jelly-surface-strong);stroke:var(--jelly-border);stroke-width:1.6}#dm-er .er-node[aria-pressed=true] rect,#dm-er .er-node:focus rect{stroke:var(--accent);stroke-width:2.5}#dm-er .er-node-title{font-weight:700}#dm-er .er-node-kind{font-size:10px}
#dm-er .er-grid{display:grid;grid-template-columns:minmax(170px,1fr) minmax(0,3fr);gap:12px}#dm-er .er-list{display:grid;gap:5px;max-height:500px;overflow:auto}
#dm-er .er-list button{text-align:left;overflow-wrap:anywhere}#dm-er small{display:block;color:var(--text-secondary)}#dm-er .er-detail{min-width:0;overflow:auto;border:1px solid var(--jelly-border);border-radius:9px;padding:12px;overflow-wrap:anywhere}
#dm-er .er-detail table{font:inherit;width:100%;min-width:410px}#dm-er .er-detail td,#dm-er .er-detail th{padding:6px;text-align:left}#dm-er .er-relation{border-top:1px solid var(--jelly-border);padding:8px 0}#dm-er .er-relation button{margin:5px}#dm-er .er-muted,#dm-er .er-legend{font-size:12px;color:var(--text-secondary)}
@media(max-width:760px){#dm-er .er-grid{grid-template-columns:minmax(0,1fr)}#dm-er .er-list{max-height:250px}}
`;
