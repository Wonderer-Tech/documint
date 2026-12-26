import type { GitHistory } from "./gitHistory";

export function gitHistoryFragments(history:GitHistory|undefined,nonce:string){
  if(!history)return {toc:"",markup:"",styles:"",script:""};
  const json=JSON.stringify(history).replace(/</g,"\\u003c");
  return {
    toc:'<ul><li><a class="toc-link level-1" href="#dm-git"><span class="toc-text">Git history</span></a></li></ul>',styles,
    markup:`<section id="dm-git" aria-label="Git history visualization">
      <div class="gh-head"><h2>Git history</h2><span data-gh="summary" role="status"></span></div>
      <div data-gh="notices" class="gh-muted"></div>
      <div data-gh="body">
        <h3>Commit activity by month (UTC)</h3><div data-gh="timeline" class="gh-timeline" role="group" aria-label="Commit timeline"></div>
        <div class="gh-metrics"><div><h3>Contributors</h3><div data-gh="authors" class="gh-bars"></div></div><div><h3>Most changed paths</h3><div data-gh="files" class="gh-bars"></div></div></div>
        <div class="gh-head"><input data-gh="search" type="search" aria-label="Search commits" placeholder="Search hash, subject, author or path…"><select data-gh="author" aria-label="Filter contributor"><option value="">All contributors</option></select><select data-gh="month" aria-label="Filter month"><option value="">All months</option></select><select data-gh="path" aria-label="Filter file"><option value="">All paths</option></select><button data-gh="clear" type="button">Clear filters</button></div>
        <label class="gh-follow"><input data-gh="follow" type="checkbox"> Include explicit rename-linked paths</label>
        <div class="gh-head"><span data-gh="count" role="status"></span><button data-gh="prev" type="button">Previous</button><span data-gh="page"></span><button data-gh="next" type="button">Next</button></div>
        <div class="gh-graph"><svg data-gh="canvas" role="group" aria-label="Commit parent graph"><g data-gh="scene"></g></svg></div>
        <div class="gh-grid"><div data-gh="list" class="gh-list" role="group" aria-label="Commits"></div><div data-gh="detail" class="gh-detail" aria-live="polite"></div></div>
      </div>
      <p class="gh-muted">Local HEAD-reachable commit evidence, not working-tree changes or all branches. Merge commits show parent topology; merge diffs are excluded to avoid counting merged edits twice. Author names are recorded names, not verified identities. Line counts omit binary/unknown statistics.</p>
    </section>`,
    script:`<script nonce="${nonce}" type="application/json" id="gh-data">${json}</script><script nonce="${nonce}">${gitHistoryScript}</script>`
  };
}

export const gitHistoryScript=String.raw`
(()=>{
  const root=document.getElementById('dm-git');if(!root)return;
  const data=JSON.parse(document.getElementById('gh-data').textContent),commits=data.commits;
  const get=n=>root.querySelector('[data-gh="'+n+'"]');
  const make=(tag,text,parent,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent.appendChild(e);return e;};
  const button=(text,parent,action)=>{const b=make('button',text,parent);b.type='button';b.onclick=action;return b;};
  const notices=get('notices'),summary=get('summary');
  summary.textContent=(data.head?'HEAD '+data.head.slice(0,10)+' · ':'')+commits.length+' commits';
  if(data.state!=='available'){make('p',data.reason||'Local Git history unavailable.',notices);get('body').hidden=true;return;}
  if(data.shallow)make('p','Shallow clone: earlier history may be missing.',notices);
  if(data.scoped)make('p','Scoped history: commits touching the documented selection or workspace folder.',notices);
  if(data.truncated)make('p','Bounded history: inspected '+data.inspected+' recent reachable commits; older history or excess file records may be omitted.',notices);
  if(data.omittedChanges)make('p',data.omittedChanges+' file change records omitted by the safety limit.',notices);
  if(!commits.length){make('p','No matching commits in the inspected history.',notices);get('body').hidden=true;return;}
  const byId=new Map(commits.map(c=>[c.id,c])),authors=new Map(),months=new Map(),paths=new Map(),aliases=new Map();
  const add=(m,k,n=1)=>m.set(k,(m.get(k)||0)+n);
  const alias=(a,b)=>{if(!aliases.has(a))aliases.set(a,new Set());aliases.get(a).add(b);};
  for(const c of commits){
    add(authors,c.author);add(months,c.date.slice(0,7));
    const changed=new Set();
    for(const f of c.changes){changed.add(f.path);if(f.previous){changed.add(f.previous);if(f.status.startsWith('R')){alias(f.path,f.previous);alias(f.previous,f.path);}}}
    for(const p of changed)add(paths,p);
  }
  const search=get('search'),author=get('author'),month=get('month'),path=get('path'),follow=get('follow'),list=get('list'),detail=get('detail'),scene=get('scene'),canvas=get('canvas');
  let selected,filtered=[],page=0;
  const pageSize=20;
  const ordered=(m)=>[...m].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  function addOptions(select,items){for(const [name,count] of items){const o=make('option',name+' ('+count+')',select);o.value=name;}}
  addOptions(author,ordered(authors));addOptions(month,[...months].sort((a,b)=>b[0].localeCompare(a[0])));addOptions(path,[...paths].sort((a,b)=>a[0].localeCompare(b[0])));
  function filterBy(control,value){control.value=value;refresh();}
  function bars(map,parent,control){
    const entries=ordered(map).slice(0,8),max=entries[0]?.[1]||1;
    for(const [name,n] of entries){const b=button(undefined,parent,()=>filterBy(control,name));b.className='gh-bar';make('span',name,b);make('strong',String(n),b);const progress=make('progress',undefined,b);progress.max=max;progress.value=n;}
  }
  bars(authors,get('authors'),author);bars(paths,get('files'),path);
  const timeline=get('timeline'),maxMonth=Math.max(...months.values());
  for(const [value,n] of [...months].sort((a,b)=>a[0].localeCompare(b[0]))){
    const b=button(undefined,timeline,()=>filterBy(month,value));b.className='gh-month';b.setAttribute('aria-label',value+' · '+n+' commits');make('strong',String(n),b);
    const meter=make('progress',undefined,b);meter.max=maxMonth;meter.value=n;make('small',value,b);
  }
  const searchable=commits.map(c=>({c,text:[c.id,c.author,c.subject,c.date,...c.changes.flatMap(f=>[f.path,f.previous||''])].join(' ').toLowerCase()}));
  function linked(name){
    const set=new Set([name]);if(!follow.checked)return set;
    const stack=[name];while(stack.length){for(const next of aliases.get(stack.pop())||[]){if(!set.has(next)){set.add(next);stack.push(next);}}}return set;
  }
  function refresh(keep=false){
    const terms=search.value.trim().toLowerCase().split(/\s+/).filter(Boolean),selectedPaths=linked(path.value);
    filtered=searchable.filter(({c,text})=>(!author.value||c.author===author.value)&&(!month.value||c.date.startsWith(month.value))&&(!path.value||c.changes.some(f=>selectedPaths.has(f.path)||selectedPaths.has(f.previous)))&&terms.every(t=>text.includes(t))).map(x=>x.c);
    page=keep&&filtered.includes(selected)?Math.floor(filtered.indexOf(selected)/pageSize):0;
    render();
  }
  function choose(c){
    if(!c)return;selected=c;
    if(!filtered.includes(c)){search.value='';author.value='';month.value='';path.value='';refresh(true);}
    else{page=Math.floor(filtered.indexOf(c)/pageSize);render();}
  }
  function svg(tag,attrs,parent,text){const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;parent.appendChild(e);return e;}
  // Compact parent graph: each row is in Git's topological order. Only draw
  // actual direct parent edges, never connect adjacent unrelated commits.
  function graph(slice){
    scene.replaceChildren();const rows=new Map(slice.map((c,i)=>[c.id,i])),width=Math.max(500,Math.min(1020,170+slice.length*38)),height=Math.max(100,slice.length*30+18);
    canvas.setAttribute('viewBox','0 0 '+width+' '+height);canvas.setAttribute('width',width);canvas.setAttribute('height',height);
    const y=i=>24+i*30;
    let lane=0;
    for(const [i,c] of slice.entries())for(const p of c.parents){
      const j=rows.get(p);if(j===undefined)continue;
      const x=40+(lane++%(Math.max(1,Math.floor((width-220)/16))))*16;
      svg('path',{d:'M 22 '+y(i)+' H '+x+' V '+y(j)+' H 22',class:'gh-edge'},scene);
    }
    for(const [i,c] of slice.entries()){
      const g=svg('g',{role:'button',tabindex:0,'aria-label':'Commit '+c.id.slice(0,10),'aria-pressed':String(selected===c),class:'gh-node'},scene);
      svg('title',{},g,c.id+' · '+c.subject);
      svg('rect',{x:4,y:y(i)-13,width:width-8,height:26,fill:'transparent'},g);
      svg('circle',{cx:22,cy:y(i),r:6},g);
      svg('text',{x:width-175,y:y(i)+4},g,c.id.slice(0,10)+' · '+c.date.slice(0,10));
      g.onclick=()=>choose(c);g.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();g.onclick();}};
    }
    if(!slice.length)svg('text',{x:16,y:32},scene,'No matching commits');
  }
  function renderDetail(){
    detail.replaceChildren();if(!selected){make('p','No matching commits.',detail);return;}
    const c=selected;make('h3',c.subject||'(No subject)',detail);make('p',c.id,detail,'gh-hash');make('p',c.author+' · '+c.date,detail,'gh-muted');
    const parents=make('div',undefined,detail,'gh-head');make('strong','Direct parents',parents);
    if(!c.parents.length)make('span',data.shallow?'None recorded (shallow boundary possible)':'None recorded',parents);
    for(const p of c.parents){if(byId.has(p))button(p.slice(0,10),parents,()=>choose(byId.get(p)));else make('span',p.slice(0,10)+' · outside displayed history',parents,'gh-muted');}
    const totals=c.changes.reduce((a,f)=>[a[0]+(f.additions||0),a[1]+(f.deletions||0),a[2]+(f.additions===undefined?1:0)],[0,0,0]);
    make('h4',c.changes.length+' file changes · +'+totals[0]+' / −'+totals[1]+(totals[2]?' · '+totals[2]+' unknown/binary':''),detail);
    if(!c.changes.length)make('p',c.parents.length>1?'Merge metadata only; merge diff excluded.':'No retained file changes.',detail,'gh-muted');
    const body=make('div',undefined,detail,'gh-changes');
    const limit=100;let start=0;
    const pager=make('div',undefined,detail,'gh-head');
    const prev=button('Previous changes',pager,()=>{start-=limit;drawChanges();}),label=make('span','',pager),next=button('Next changes',pager,()=>{start+=limit;drawChanges();});
    function drawChanges(){
      body.replaceChildren();prev.disabled=start===0;next.disabled=start+limit>=c.changes.length;pager.hidden=c.changes.length<=limit;
      label.textContent=(start+1)+'–'+Math.min(start+limit,c.changes.length)+' of '+c.changes.length;
      for(const f of c.changes.slice(start,start+limit)){
        const row=make('div',undefined,body,'gh-change');make('strong',f.status,row);
        const name=f.previous?f.previous+' → '+f.path:f.path;
        button(name,row,()=>{path.value=f.path;refresh();});
        make('span',f.binary?'Binary':f.additions===undefined?'Unknown':'+'+f.additions+' / −'+f.deletions,row,'gh-muted');
      }
    }
    drawChanges();
  }
  function render(){
    list.replaceChildren();const pages=Math.max(1,Math.ceil(filtered.length/pageSize));page=Math.max(0,Math.min(page,pages-1));
    const slice=filtered.slice(page*pageSize,page*pageSize+pageSize);if(!slice.includes(selected))selected=slice[0];
    const matchedPaths=linked(path.value);const totals=filtered.reduce((a,c)=>{for(const f of c.changes){if(path.value&&!matchedPaths.has(f.path)&&!matchedPaths.has(f.previous))continue;a[0]+=f.additions||0;a[1]+=f.deletions||0;}return a;},[0,0]);
    get('count').textContent=filtered.length+' of '+commits.length+' commits · +'+totals[0]+' / −'+totals[1];get('page').textContent=(page+1)+' / '+pages;
    get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
    for(const c of slice){const b=button(c.subject||'(No subject)',list,()=>choose(c));b.setAttribute('aria-pressed',String(c===selected));make('small',c.id.slice(0,10)+' · '+c.author+' · '+c.date.slice(0,10),b);}
    graph(slice);renderDetail();
  }
  search.oninput=()=>refresh();author.onchange=month.onchange=path.onchange=follow.onchange=()=>refresh();
  get('prev').onclick=()=>{page--;render();};get('next').onclick=()=>{page++;render();};
  get('clear').onclick=()=>{search.value='';author.value='';month.value='';path.value='';follow.checked=false;refresh();};
  refresh();
})();
`;
const styles=String.raw`
#dm-git{margin:12px 0 28px;padding:16px;border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);color:var(--text-primary);font:13px/1.5 system-ui,sans-serif;min-width:0}
#dm-git .gh-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
#dm-git h2{font-size:17px;margin:0 auto 0 0;padding:0;border:0;background:none}#dm-git h3,#dm-git h4{font-size:14px;margin:8px 0;padding:0;border:0;background:none}
#dm-git :is(button,input,select){font:inherit;color:inherit;border:1px solid var(--jelly-border);background:var(--bg-secondary);border-radius:8px;padding:7px;min-width:0;max-width:100%}
#dm-git input[type=search]{flex:1 1 220px}#dm-git select{max-width:min(100%,240px)}#dm-git button{cursor:pointer;overflow-wrap:anywhere}#dm-git button:disabled{opacity:.45}#dm-git button[aria-pressed=true],#dm-git button:hover:not(:disabled){border-color:var(--accent)}
#dm-git .gh-timeline{display:flex;gap:5px;overflow:auto;padding-bottom:6px}#dm-git .gh-month{display:grid;gap:4px;min-width:80px;text-align:center}
#dm-git .gh-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}#dm-git .gh-bars{display:grid;gap:4px}#dm-git .gh-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px;text-align:left}
#dm-git progress{width:100%;height:8px;accent-color:var(--accent)}#dm-git .gh-bar progress{grid-column:1/-1}
#dm-git .gh-graph{overflow:auto;max-height:420px;border:1px solid var(--jelly-border);border-radius:10px;background:var(--bg-secondary)}
#dm-git .gh-graph svg{display:block;min-width:100%;color:var(--text-secondary)}#dm-git svg text{fill:var(--text-primary);font:12px system-ui;pointer-events:none}#dm-git .gh-edge{fill:none;stroke:var(--text-secondary);stroke-width:1.3}#dm-git .gh-node{cursor:pointer}#dm-git .gh-node circle{fill:var(--accent);stroke:var(--bg-secondary);stroke-width:2}#dm-git .gh-node[aria-pressed=true] circle,#dm-git .gh-node:focus circle{stroke:var(--text-primary);stroke-width:3}
#dm-git .gh-grid{display:grid;grid-template-columns:minmax(160px,1fr) minmax(0,2fr);gap:12px;margin-top:10px}#dm-git .gh-list{display:grid;gap:5px;max-height:520px;overflow:auto}#dm-git .gh-list button{text-align:left}#dm-git small{display:block;color:var(--text-secondary)}#dm-git .gh-detail{min-width:0;border:1px solid var(--jelly-border);border-radius:9px;padding:12px;overflow-wrap:anywhere}
#dm-git .gh-change{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:6px;align-items:center;margin:5px 0}#dm-git .gh-change button{text-align:left}#dm-git .gh-muted,#dm-git .gh-hash{font-size:12px;color:var(--text-secondary)}#dm-git .gh-hash{overflow-wrap:anywhere}
@media(max-width:760px){#dm-git .gh-grid,#dm-git .gh-metrics{grid-template-columns:minmax(0,1fr)}#dm-git .gh-list{max-height:250px}}
`;
