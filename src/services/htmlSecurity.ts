import type { FlowReport } from "./d2Flows";
import { SECURITY_TRACE_PAGE_EDGES, securityRules, securityTraceSteps } from "./securityReport";

export function securityFragments(report:FlowReport|undefined,nonce:string){
  if(!report?.security)return {toc:"",markup:"",styles:"",script:""};
  const charts=report.charts.flatMap((c,index)=>c.securityId?[{id:c.securityId,page:c.securityPage??0,index}]:[]);
  const data=JSON.stringify({...report.security,rules:securityRules,charts}).replace(/</g,"\\u003c");
  return {toc:'<ul><li><a class="toc-link level-1" href="#dm-security"><span class="toc-text">Security visualization</span></a></li></ul>',
    markup:`<section id="dm-security" aria-label="Security visualization">
      <h2>Security visualization</h2><div class="sv-summary" data-sv="summary" role="status"></div>
      <div class="sv-controls"><input type="search" data-sv="search" aria-label="Find security evidence" placeholder="Find file or risk…">
      <select data-sv="severity" aria-label="Review priority"><option value="">All priorities</option><option value="high">High priority</option><option value="medium">Medium priority</option><option value="review">Review</option><option value="coverage">Analysis coverage</option></select>
      <select data-sv="rule" aria-label="Risk category"><option value="">All risk categories</option></select></div>
      <div class="sv-grid"><div><div class="sv-list" data-sv="list" role="group" aria-label="Security findings"></div>
      <div class="sv-controls"><button data-sv="prev" type="button">Previous</button><span data-sv="page" role="status"></span><button data-sv="next" type="button">Next</button></div></div>
      <div data-sv="detail" class="sv-detail" aria-live="polite"></div></div>
      <p class="sv-note">Static review candidates, not confirmed vulnerabilities or proof of exploitability. Value dependencies are conservative and flow-insensitive; aggregate fields, validation, sanitization, reassignment, control paths and unresolved calls may affect results. No secret values are included in security evidence. Other languages receive limited syntax checks rather than inferred taint paths.</p>
    </section>`,styles,script:`<script nonce="${nonce}" type="application/json" id="sv-data">${data}</script><script nonce="${nonce}">${securityScript}</script>`};
}
export const securityScript=String.raw`
(()=>{
  const root=document.getElementById('dm-security');if(!root)return;
  const {findings,totals,coverage,omitted,sourceCount,sinkCount,unresolvedCalls,unresolvedCallBreakdown,dynamicReceiverBreakdown,producedReceiverBreakdown,callResultBreakdown,mongoCalls,stringCalls,unresolvedStringMethods,arrayCalls,unresolvedArrayMethods,runtimeCalls,unresolvedOtherMethods,rules,charts}=JSON.parse(document.getElementById('sv-data').textContent);
  const get=k=>root.querySelector('[data-sv="'+k+'"]');
  const make=(tag,text,p,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;p.appendChild(e);return e;};
  const button=(text,p,fn)=>{const b=make('button',text,p);b.type='button';b.onclick=fn;return b;};
  const summary=get('summary'),search=get('search'),severity=get('severity'),rule=get('rule'),list=get('list'),detail=get('detail');
  const labels={high:'High priority',medium:'Medium priority',review:'Review'};
  for(const k of Object.keys(labels)){const b=button(undefined,summary,()=>{severity.value=k;refresh();});b.dataset.severity=k;make('strong',String(totals[k]),b);make('span',labels[k],b);}
  const cb=button(undefined,summary,()=>{severity.value='coverage';refresh();});make('strong',coverage.filter(f=>f.state==='measured'||f.state==='limited').length+' / '+coverage.length,cb);make('span','Files checked',cb);
  make('p',sourceCount+' tracked sources · '+sinkCount+' recognized sink sites · '+unresolvedCalls+' unresolved graph calls'+(omitted?' · '+omitted+' findings omitted by safety limits':''),summary,'sv-note');
  if(unresolvedCallBreakdown){
    const breakdown=make('details',undefined,summary,'sv-note');
    make('summary','Unresolved call breakdown',breakdown);
    const rows=make('ul',undefined,breakdown);
    const reasons={externalImport:'External import',dynamicReceiver:'Dynamic receiver',localBinding:'Unresolved local binding or import',ambiguousSite:'Ambiguous call-site coordinates',missingSignature:'Resolved callee with no data-flow signature'};
    for(const [key,label] of Object.entries(reasons)){
      const row=make('li',undefined,rows);
      make('span',label+' · '+unresolvedCallBreakdown[key],row);
      if(key!=='dynamicReceiver'||!unresolvedCallBreakdown[key]||!dynamicReceiverBreakdown)continue;
      const receiverRows=make('ul',undefined,row);
      const receiverLabels={runtime:'Runtime global',imported:'Imported binding',produced:'Call, constructor or awaited result',property:'Property access',literal:'Literal receiver',unknown:'Unproven receiver'};
      for(const [kind,caption] of Object.entries(receiverLabels)){
        const receiver=make('li',undefined,receiverRows);
        make('span',caption+' · '+dynamicReceiverBreakdown[kind],receiver);
        if(kind!=='produced'||!dynamicReceiverBreakdown[kind]||!producedReceiverBreakdown)continue;
        const producerRows=make('ul',undefined,receiver);
        const producerLabels={call:'Call result',constructor:'Constructor result',awaited:'Awaited result',dynamicImport:'Dynamic import result'};
        for(const [origin,title] of Object.entries(producerLabels)){
          const producer=make('li',undefined,producerRows);
          make('span',title+' · '+producedReceiverBreakdown[origin],producer);
          if(origin!=='call'||!producedReceiverBreakdown.call||!callResultBreakdown)continue;
          const methodRows=make('ul',undefined,producer);
          const names={arrayNamed:'Array-like method name',stringNamed:'String-like method name',cursorNamed:'Cursor-like method name',other:'Other method name'};
          for(const [key,label] of Object.entries(names)){
            const method=make('li',undefined,methodRows);
            make('span',label+' · '+callResultBreakdown[key],method);
            const remaining=key==='stringNamed'?unresolvedStringMethods:key==='arrayNamed'?unresolvedArrayMethods:key==='other'?unresolvedOtherMethods:undefined;
            if(!callResultBreakdown[key]||!remaining)continue;
            const labels=make('ul',undefined,method);
            for(const [name,count] of Object.entries(remaining).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])))
              make('li',name+' · '+count,labels);
          }
        }
      }
    }
  }
  function showRecognizedCalls(label,calls){
    if(!calls?.length)return;
    const details=make('details',undefined,summary,'sv-note');
    make('summary',label+' · '+calls.reduce((total,row)=>total+row.count,0),details);
    const rows=make('ul',undefined,details);
    for(const {target,count,example} of calls){
      const row=make('li',undefined,rows);
      make('span',target+' · '+count+' ',row);
      source(row,example.path,example.line,'Source example');
    }
  }
  showRecognizedCalls('MongoDB driver calls',mongoCalls);
  showRecognizedCalls('String built-in calls',stringCalls);
  showRecognizedCalls('Array built-in calls',arrayCalls);
  showRecognizedCalls('DOM and runtime API calls',runtimeCalls);
  for(const [key,value] of Object.entries(rules)){const o=make('option',value.title,rule);o.value=key;}
  const traceSteps = (${securityTraceSteps.toString()});
  let filtered=[],selected,page=0,tracePage=0;const size=24;
  function source(p,path,line,caption){
    const parts=path.replace(/\\/g,'/').split('/');
    if(parts.some(s=>!s||s==='..'||s==='.')||/^[A-Za-z]:/.test(path))return;
    const a=make('a',(caption?caption+' · ':'')+path+':'+line+' ↗',p);a.href='../'+parts.map(encodeURIComponent).join('/')+'#L'+line;a.target='_blank';a.rel='noopener';
  }
  function refresh(){
    const terms=search.value.toLowerCase().trim().split(/\s+/).filter(Boolean),cov=severity.value==='coverage';
    filtered=(cov?coverage:findings).filter(f=>(cov||(!severity.value||f.severity===severity.value)&&(!rule.value||f.rule===rule.value))&&terms.every(t=>(f.path+' '+(f.source?.path||'')+' '+(cov?f.language+' '+f.state+' '+f.method:rules[f.rule].title+' '+f.label)).toLowerCase().includes(t)));
    selected=undefined;page=tracePage=0;render();
  }
  function render(){
    list.replaceChildren();const pages=Math.max(1,Math.ceil(filtered.length/size));page=Math.max(0,Math.min(page,pages-1));
    const rows=filtered.slice(page*size,(page+1)*size);
    if(!rows.includes(selected)){selected=rows[0];tracePage=0;}
    get('page').textContent=filtered.length+' '+(severity.value==='coverage'?'files':'findings')+' · '+(page+1)+' / '+pages;
    get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
    for(const f of rows){const b=button(undefined,list,()=>{selected=f;tracePage=0;render();});b.dataset.severity=f.severity||f.state;b.setAttribute('aria-pressed',String(f===selected));make('strong',f.rule?rules[f.rule].title:f.path,b);make('small',f.rule?f.path+':'+f.line+' · '+(f.kind==='trace'?'Value path':'Direct syntax'):f.state+' · '+f.language,b);}
    renderDetail();
  }
  function renderDetail(){
    detail.replaceChildren();const f=selected;
    if(!f){make('p',severity.value==='coverage'?'No matching files.':'No matching retained findings. Review analysis coverage; absence does not establish security.',detail);return;}
    if(!f.rule){make('h3',f.path,detail);make('p',f.state+' · '+f.method,detail);make('p',f.reason||'Source-level rules applied; runtime verification not performed.',detail);return;}
    const meta=rules[f.rule];make('h3',meta.title,detail);make('strong',labels[f.severity]+' · '+(f.kind==='trace'?'Possible source-to-sink path':'Direct syntax candidate'),detail);
    source(detail,f.path,f.line,'Evidence');make('p',f.label,detail);make('small','Column '+f.column,detail);
    if(f.source){
      make('h4','Source → sink',detail);
      source(detail,f.source.path,f.source.line,f.source.label);
      if(f.omittedSteps)make('p',f.omittedSteps+' earlier dependency steps omitted; retained graph starts at an intermediate node.',detail,'sv-note');
      const steps=traceSteps(f),per=${SECURITY_TRACE_PAGE_EDGES},pages=Math.max(1,Math.ceil((steps.length-1)/per));tracePage=Math.max(0,Math.min(tracePage,pages-1));
      const path=make('div',undefined,detail,'sv-path');
      for(const [i,s] of steps.slice(tracePage*per,(tracePage+1)*per+1).entries()){
        if(i)make('span','↓ '+(s.relation||'dependency'),path,'sv-arrow');
        const row=make('div',undefined,path,'sv-node');make('strong',s.label,row);source(row,s.path,s.line);
        if(s.transfer)source(row,s.transfer.path,s.transfer.line,'Transfer');
      }
      if(pages>1){const controls=make('div',undefined,detail,'sv-controls');const prev=button('Previous steps',controls,()=>{tracePage--;renderDetail();});prev.disabled=tracePage===0;make('span',(tracePage+1)+' / '+pages,controls);const next=button('Next steps',controls,()=>{tracePage++;renderDetail();});next.disabled=tracePage+1>=pages;}
      const matches=charts.filter(c=>c.id===f.id),chart=matches.find(c=>c.page===tracePage);
      if(chart)button('Open D2 security flow',detail,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:chart.index}})));
      else make('p','D2 page unavailable; retained source evidence is shown above.',detail,'sv-note');
    }
    make('h4','Review guidance',detail);make('p',meta.advice,detail);
  }
  search.oninput=severity.onchange=rule.onchange=refresh;
  get('prev').onclick=()=>{page--;render();};get('next').onclick=()=>{page++;render();};refresh();
})();
`;
const styles=String.raw`
#dm-security{margin:12px 0 28px;padding:16px;border:1px solid var(--jelly-border);border-radius:18px;background:var(--jelly-surface-strong);color:var(--text-primary);font:13px/1.5 system-ui,sans-serif;min-width:0}
#dm-security .sv-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}
#dm-security .sv-summary strong{font-size:22px;display:block}
#dm-security .sv-summary p{grid-column:1/-1}
#dm-security .sv-controls{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:10px 0}
#dm-security input,#dm-security select,#dm-security button{font:inherit;color:inherit;min-width:0;max-width:100%;padding:8px;border:1px solid var(--jelly-border);border-radius:9px;background:var(--bg-secondary)}
#dm-security input{flex:1 1 180px}
#dm-security button{text-align:left;cursor:pointer}
#dm-security button:disabled{opacity:.45;cursor:default}
#dm-security button[aria-pressed="true"]{outline:2px solid var(--accent,#60a5fa);outline-offset:-2px}
#dm-security [data-severity="high"]{border-left:4px solid #e76c6c}
#dm-security [data-severity="medium"]{border-left:4px solid #e6a54f}
#dm-security [data-severity="review"]{border-left:4px solid #7ca5dc}
#dm-security .sv-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:12px}
#dm-security .sv-list{display:grid;align-content:start;max-height:440px;overflow:auto;gap:6px;padding:2px}
#dm-security .sv-list strong,#dm-security .sv-list small,#dm-security .sv-detail a,#dm-security .sv-detail small{display:block}
#dm-security .sv-list button,#dm-security .sv-detail{overflow-wrap:anywhere}
#dm-security .sv-detail{border:1px solid var(--jelly-border);border-radius:10px;padding:12px;min-width:0}
#dm-security .sv-path{display:grid;gap:4px;margin:8px 0}
#dm-security .sv-node{padding:6px 9px;border:1px solid var(--jelly-border);border-radius:8px;min-width:0}
#dm-security .sv-arrow{color:var(--text-secondary);padding-left:8px}
#dm-security .sv-note{font-size:12px;color:var(--text-secondary)}
@media(max-width:720px){#dm-security .sv-grid{grid-template-columns:1fr}}
`;
