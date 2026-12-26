import type { FlowReport } from "./d2Flows";

export function deadCodeFragments(report:FlowReport|undefined,nonce:string){
  if(!report?.deadCode)return {toc:"",markup:"",styles:"",script:""};
  const charts=report.charts.flatMap((c,index)=>c.group==="Execution"&&c.nodes.length?
    [{index,path:c.nodes[0].path,line:c.nodes[0].line,name:c.nodes[0].label,lines:[...new Set(c.nodes.map(n=>n.line))]}]:[]);
  const payload=JSON.stringify({...report.deadCode,charts}).replace(/</g,"\\u003c");
  return {
    toc:'<ul><li><a class="toc-link level-1" href="#dm-dead-code"><span class="toc-text">Dead code detection</span></a></li></ul>',
    markup:`<section id="dm-dead-code" aria-label="Dead code detection">
      <h2>Dead code detection</h2><div data-dc="summary" class="dc-summary" role="status"></div>
      <div class="dc-controls"><input data-dc="search" type="search" aria-label="Search dead code findings" placeholder="Find file or finding…">
        <select data-dc="kind" aria-label="Filter finding type"><option value="">All findings</option><option value="unreachable">Unreachable statements</option><option value="unused-function">Potentially unused functions</option><option value="unobserved-export">Unobserved exports</option><option value="coverage">Analysis coverage</option></select>
        <select data-dc="language" aria-label="Filter language"><option value="">All languages</option></select></div>
      <div class="dc-grid"><div data-dc="rows" class="dc-rows" role="group" aria-label="Finding list"></div><div data-dc="detail" class="dc-detail" aria-live="polite"></div></div>
      <div class="dc-controls"><button data-dc="prev" type="button">Previous</button><span data-dc="page" role="status"></span><button data-dc="next" type="button">Next</button></div>
      <p class="dc-note">Source-level findings only. An unreachable statement is proven by a recognized local control transfer, not a runtime trace. Unused functions and unobserved exports are candidates, not safe deletion recommendations. External callers, reflection, framework entry points, build transforms and unresolved imports may affect results. Coverage shows unmeasured or limited files.</p>
    </section>`,
    styles,
    script:`<script nonce="${nonce}" type="application/json" id="dc-data">${payload}</script><script nonce="${nonce}">${deadCodeScript}</script>`
  };
}
export const deadCodeScript=String.raw`
(()=>{
  const root=document.getElementById('dm-dead-code');if(!root)return;
  const {files,charts,exportChecksSuppressed}=JSON.parse(document.getElementById('dc-data').textContent);
  const get=k=>root.querySelector('[data-dc="'+k+'"]');
  const make=(tag,text,p,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;p.appendChild(e);return e;};
  const labels={'unreachable':'Unreachable','unused-function':'Potentially unused','unobserved-export':'Unobserved export'};
  const all=files.flatMap(f=>f.sites.map(s=>({f,s})));
  const totals=Object.fromEntries(Object.keys(labels).map(k=>[k,all.filter(r=>r.s.kind===k).length]));
  const summary=get('summary'),search=get('search'),kind=get('kind'),language=get('language'),rows=get('rows'),detail=get('detail');
  for(const k of Object.keys(labels)){const item=make('button',undefined,summary);item.type='button';item.dataset.kind=k;make('strong',String(totals[k]),item);make('span',labels[k],item);item.onclick=()=>{kind.value=k;refresh();};}
  const coverage=make('button',undefined,summary);coverage.type='button';make('strong',files.filter(f=>f.state==='measured').length+' / '+files.length,coverage);make('span','Measured files',coverage);
  coverage.onclick=()=>{kind.value='coverage';refresh();};
  const omitted=files.reduce((n,f)=>n+f.omitted,0);
  if(omitted)make('p',omitted+' additional findings omitted by per-file safety limits.',summary,'dc-note');
  if(exportChecksSuppressed)make('p','Unobserved-export checks suppressed: a dynamic module target was found.',summary,'dc-note');
  for(const lang of [...new Set(files.map(f=>f.language))].sort()){const o=make('option',lang,language);o.value=lang;}
  let filtered=[],page=0,selected;const size=30;
  const cov=files.map(f=>({f}));
  function link(path,line,p){
    const parts=path.replace(/\\/g,'/').split('/');
    if(!parts.length||parts.some(s=>!s||s==='.'||s==='..')||/^[A-Za-z]:/.test(path))return;
    const a=make('a',path+':'+line+' ↗',p);a.href='../'+parts.map(encodeURIComponent).join('/')+'#L'+line;a.target='_blank';a.rel='noopener';
  }
  function refresh(){
    const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    filtered=(kind.value==='coverage'?cov:all).filter(({f,s})=>
      (!language.value||f.language===language.value)&&(!kind.value||kind.value==='coverage'||s?.kind===kind.value)&&
      terms.every(t=>(f.path+' '+f.language+' '+(s?s.name+' '+s.reason:f.state+' '+f.method+' '+(f.reason||''))).toLowerCase().includes(t)));
    page=0;selected=undefined;render();
  }
  function render(){
    rows.replaceChildren();const pages=Math.max(1,Math.ceil(filtered.length/size));page=Math.max(0,Math.min(page,pages-1));
    const slice=filtered.slice(page*size,(page+1)*size);if(!slice.includes(selected))selected=slice[0];
    get('page').textContent=filtered.length+' '+(kind.value==='coverage'?'files':'findings')+' · '+(page+1)+' / '+pages;
    get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
    for(const r of slice){
      const {f,s}=r,b=make('button',undefined,rows);b.type='button';b.dataset.kind=s?.kind||f.state;
      b.setAttribute('aria-pressed',String(r===selected));make('strong',s?s.name:f.path,b);
      make('small',s?labels[s.kind]+' · '+f.path+':'+s.line:f.state+' · '+f.language,b);
      b.onclick=()=>{selected=r;render();};
    }
    renderDetail();
  }
  function renderDetail(){
    detail.replaceChildren();
    if(!selected){make('p',kind.value==='coverage'?'No matching files.':'No matching retained findings. See analysis coverage for limitations.',detail);return;}
    const {f,s}=selected;
    make('h3',s?s.name:f.path,detail);
    if(!s){
      make('p',f.state+' · '+(f.method||'No analysis method'),detail);
      make('p',f.reason||'Static checks completed within the documented scope.',detail);
      make('p',f.sites.length+' retained findings · '+f.omitted+' omitted',detail);return;
    }
    make('strong',labels[s.kind],detail);link(f.path,s.line,detail);
    make('p','Lines '+s.line+'–'+s.endLine+' · column '+s.column,detail);
    make('p',s.reason,detail);
    if(s.evidenceLine!==undefined){make('strong','Control-transfer evidence',detail);link(f.path,s.evidenceLine,detail);}
    const matching=charts.filter(c=>c.path===f.path&&(s.kind==='unused-function'?c.line===s.line&&c.name===s.name:
      s.kind==='unreachable'&&c.lines.includes(s.evidenceLine)));
    if(matching.length===1){const b=make('button','Open execution flow',detail);b.type='button';b.onclick=()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:matching[0].index}}));}
    if(f.reason)make('p',f.reason,detail,'dc-note');
  }
  search.oninput=kind.onchange=language.onchange=refresh;
  get('prev').onclick=()=>{page--;render();};get('next').onclick=()=>{page++;render();};
  refresh();
})();
`;
const styles=String.raw`
#dm-dead-code{margin:12px 0 28px;padding:16px;border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);color:var(--text-primary);font:13px/1.5 system-ui,sans-serif;min-width:0}
#dm-dead-code .dc-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin:10px 0}
#dm-dead-code button,#dm-dead-code input,#dm-dead-code select{font:inherit;color:inherit;background:var(--jelly-surface);border:1px solid var(--jelly-border);border-radius:9px;padding:8px;min-width:0}
#dm-dead-code button{cursor:pointer;text-align:left}
#dm-dead-code button:disabled{opacity:.45;cursor:default}
#dm-dead-code button[aria-pressed="true"]{outline:2px solid var(--accent-color,#60a5fa);outline-offset:-2px}
#dm-dead-code button[data-kind="unreachable"]{border-left:4px solid #e76c6c}
#dm-dead-code button[data-kind="unused-function"]{border-left:4px solid #e6a54f}
#dm-dead-code button[data-kind="unobserved-export"]{border-left:4px solid #7ca5dc}
#dm-dead-code .dc-summary button strong{display:block;font-size:22px}
#dm-dead-code .dc-summary p{grid-column:1/-1}
#dm-dead-code .dc-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0}
#dm-dead-code .dc-controls input{flex:1 1 180px}
#dm-dead-code .dc-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
#dm-dead-code .dc-rows{display:grid;gap:6px;align-content:start;max-height:450px;overflow:auto;padding:2px}
#dm-dead-code .dc-rows button,#dm-dead-code .dc-detail{overflow-wrap:anywhere}
#dm-dead-code .dc-rows strong,#dm-dead-code .dc-rows small,#dm-dead-code .dc-detail a,#dm-dead-code .dc-detail strong{display:block}
#dm-dead-code .dc-detail{border:1px solid var(--jelly-border);border-radius:10px;padding:12px;min-width:0}
#dm-dead-code .dc-detail h3{margin-top:0}
#dm-dead-code .dc-note{color:var(--text-secondary);font-size:12px}
@media(max-width:720px){#dm-dead-code .dc-grid{grid-template-columns:1fr}}
`;
