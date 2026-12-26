import type {FlowReport} from "./d2Flows";
import {codeSearchTerms,rankCodeSearch,type SearchDocument} from "./codeSearch";
type ChartLink={index:number;label:string};
export function codeSearchFragments(report:FlowReport|undefined,nonce:string){
 if(!report?.codeSearch)return {toc:"",markup:"",styles:"",script:""};
 // Generate only exact chart mappings. Historical/synthetic architecture
 // nodes must never masquerade as source search results.
 const functionCharts=new Map<string,ChartLink[]>(),routineCharts=new Map<string,ChartLink[]>(),journeys=new Map<string,ChartLink>(),entities=new Map<string,ChartLink>(),calls=new Map<string,ChartLink>(),imports=new Map<string,ChartLink>();
 const add=(map:Map<string,ChartLink[]>,key:string,c:ChartLink)=>{const rows=map.get(key)??[];if(!rows.some(r=>r.label===c.label))rows.push(c);map.set(key,rows);};
 for(const [i,c] of report.charts.entries()){
  if(c.journeyId&&c.group==="Feature journey"&&!journeys.has(c.journeyId))journeys.set(c.journeyId,{index:i,label:"Feature journey"});
  if(c.functionId&&["Execution","Calls","Data flow"].includes(c.group))add(functionCharts,c.functionId,{index:i,label:c.group});
  if(c.group==="Execution"&&c.nodes[0]){const key=JSON.stringify([c.nodes[0].path,c.nodes[0].line,c.nodes[0].label]);const rows=routineCharts.get(key)??[];rows.push({index:i,label:"Execution"});routineCharts.set(key,rows);}
  if(c.group==="Database ER")for(const n of c.nodes)if(n.entityId&&!entities.has(n.entityId))entities.set(n.entityId,{index:i,label:"Database ER"});
  if(c.group==="Calls")for(const e of c.edges){
   const a=c.nodes[e.from]?.callId,b=c.nodes[e.to]?.callId;
   if(a&&b){const key=JSON.stringify([a,b]);if(!calls.has(key)||c.functionId===a)calls.set(key,{index:i,label:"Call graph"});}
  }
  if(c.group==="Imports"&&c.nodes[0])for(const e of c.edges){const a=c.nodes[e.from].path,b=c.nodes[e.to].path;imports.set(JSON.stringify([a,b]),{index:i,label:"Import graph"});}
 }
 function links(d:SearchDocument):ChartLink[]{
  if(d.kind==="call"&&d.functionId&&d.calleeId){const c=calls.get(JSON.stringify([d.functionId,d.calleeId]));return c?[c]:[];}
  if(d.kind==="dependency"&&d.target){const c=imports.get(JSON.stringify([d.path,d.target.path]));return c?[c]:[];}
  if(d.journeyId){const c=journeys.get(d.journeyId);return c?[c]:[];}
  if(d.entityId){const c=entities.get(d.entityId);return c?[c]:[];}
  if(d.functionId)return functionCharts.get(d.functionId)??[];
  if(d.kind==="function"){const c=routineCharts.get(JSON.stringify([d.path,d.line,d.name]));if(c?.length===1)return c;}
  return [];
 }
 const chartLinks=report.codeSearch.documents.flatMap((d,id)=>{const found=links(d);return found.length?[{id,links:found}]:[];});
 const data=JSON.stringify({...report.codeSearch,chartLinks}).replace(/</g,"\\u003c");
 return {toc:'<ul><li><a class="toc-link level-1" href="#dm-code-search"><span class="toc-text">Code search</span></a></li></ul>',
 markup:`<section id="dm-code-search" aria-label="Natural language code search">
 <div class="cs-heading"><h2>Find code</h2><span data-cs="coverage" role="status"></span></div>
 <form data-cs="form" class="cs-form"><label for="cs-query">Search source</label><div class="cs-query"><input id="cs-query" data-cs="query" type="search" autocomplete="off" spellcheck="false" placeholder="Where is the login request validated?" maxlength="400"><button type="submit">Search</button><button data-cs="clear" type="button">Clear</button></div>
 <div class="cs-controls"><select data-cs="kind" aria-label="Result category"><option value="">All categories</option></select><select data-cs="language" aria-label="Source language"><option value="">All languages</option></select><input data-cs="path" type="search" aria-label="Filter source path" placeholder="Filter path…"></div></form>
 <div class="cs-count" data-cs="status" role="status"></div>
 <div class="cs-grid"><div><div data-cs="results" class="cs-results" role="group" aria-label="Ranked search results"></div><div class="cs-controls"><button data-cs="prev" type="button">Previous</button><span data-cs="page" role="status"></span><button data-cs="next" type="button">Next</button></div></div><div data-cs="detail" class="cs-detail" aria-live="polite"></div></div>
 <p class="cs-note">Offline lexical relevance, not AI-generated answers. Search names, identifiers, selected structural relationships and paths; quotes match a contiguous name/path phrase. Results show indexed evidence, not proof of runtime behavior. Raw source literals and comments are not indexed.</p>
 </section>`,
 styles,script:`<script nonce="${nonce}" type="application/json" id="cs-data">${data}</script><script nonce="${nonce}">const documintCodeSearchTerms=(${codeSearchTerms.toString()});const documintRankCodeSearch=(${rankCodeSearch.toString()});${codeSearchScript}</script>`};
}
export const codeSearchScript=String.raw`
(()=>{
 const root=document.getElementById('dm-code-search');if(!root)return;
 const index=JSON.parse(document.getElementById('cs-data').textContent),get=k=>root.querySelector('[data-cs="'+k+'"]');
 const make=(tag,text,p,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;p.appendChild(e);return e;};
 const button=(text,p,fn)=>{const e=make('button',text,p);e.type='button';e.onclick=fn;return e;};
 const labels={file:'File',function:'Function',class:'Class / type',symbol:'Declaration',call:'Resolved call',dependency:'Dependency',api:'API endpoint',database:'Database entity',entry:'Entry candidate'};
 const query=get('query'),kind=get('kind'),language=get('language'),path=get('path'),list=get('results'),detail=get('detail');
 const charts=new Map(index.chartLinks.map(c=>[c.id,c.links]));
 const headings=new Map(Array.from(document.querySelectorAll('main [data-documint-file-path][id]'),h=>[h.dataset.documintFilePath,h.id]));
 for(const k of Object.keys(labels)){if(!index.documents.some(d=>d.kind===k))continue;const o=make('option',labels[k],kind);o.value=k;}
 for(const lang of [...new Set(index.documents.map(d=>d.language))].sort()){const o=make('option',lang,language);o.value=lang;}
 const s=index.stats;
 get('coverage').textContent=index.documents.length+' indexed records · '+s.files+' files · '+s.identifierFiles+' parser-available files'+(s.partial?' · partial index':'');
 if(s.partial)make('p',s.unavailableFiles+' files without identifier facts · '+s.partialFiles+' files with partially available routine/script evidence · '+s.omittedSites+' identifier sites, '+s.omittedDocuments+' records and '+s.omittedPostings+' term insertions omitted by limits.',root,'cs-note');
 let result={hits:[],total:0,queryTerms:[],ignored:[],limited:false},selected,page=0,timer;
 const size=20;
 function source(parent,p,line,label){
  const segments=p.replace(/\\/g,'/').split('/');
  if(segments.some(x=>!x||x==='.'||x==='..')||/^[A-Za-z]:/.test(p)||!Number.isSafeInteger(line)||line<1)return;
  const a=make('a',label||p+':'+line+' ↗',parent);a.href='../'+segments.map(encodeURIComponent).join('/')+'#L'+line;a.target='_blank';a.rel='noopener';
 }
 function run(){
  clearTimeout(timer);result=documintRankCodeSearch(index,query.value,{kind:kind.value,language:language.value,path:path.value},documintCodeSearchTerms);
  page=0;selected=undefined;render();
 }
 function render(){
  list.replaceChildren();
  const pages=Math.max(1,Math.ceil(result.hits.length/size));page=Math.max(0,Math.min(page,pages-1));const rows=result.hits.slice(page*size,(page+1)*size);
  if(!rows.includes(selected))selected=rows[0];
  get('status').textContent=(!query.value.trim()&&!kind.value&&!language.value&&!path.value)?'Enter a question, function name, path or keyword.':result.total+' matching records'+(result.limited?' · showing up to 200 results / bounded query':'')+(result.queryTerms.length?' · '+result.queryTerms.length+' query terms':'');
  get('page').textContent=(page+1)+' / '+pages;get('prev').disabled=page===0;get('next').disabled=page+1>=pages;
  for(const hit of rows){const d=index.documents[hit.id],b=button(undefined,list,()=>{selected=hit;render();});b.setAttribute('aria-pressed',String(hit===selected));
   make('strong',d.name,b);make('small',labels[d.kind]+' · '+d.path+':'+d.line,b);
   if(hit.exact)make('span','Exact name/path',b,'cs-match');else if(hit.total)make('span',hit.matched+'/'+hit.total+' query terms',b,'cs-match');
  }
  detail.replaceChildren();
  if(!selected){make('p',query.value.trim()?'No indexed evidence matches these filters. Try fewer words or a source identifier.':'Choose a search result to inspect source evidence.',detail);return;}
  const d=index.documents[selected.id];
  make('small',labels[d.kind]+' · '+d.language,detail);make('h3',d.name,detail);
  if(d.detail)make('p',d.detail,detail);
  source(detail,d.path,d.line,d.path+':'+d.line+(d.endLine?'–'+d.endLine:'')+' ↗');
  if(headings.has(d.path)){const a=make('a','File documentation',detail,'cs-doc-link');a.href='#'+headings.get(d.path);}
  if(d.target){make('h4','Resolved target',detail);source(detail,d.target.path,d.target.line,d.target.name+' · '+d.target.path+':'+d.target.line+' ↗');}
  if(selected.evidence.length){
   make('h4','Why this matched',detail);
   const notes=make('div',undefined,detail,'cs-evidence');
   for(const e of selected.evidence){
    const row=make('div',undefined,notes);
    make('span',e.term===e.indexed?e.term:e.term+' → '+e.indexed,row);
    source(row,d.path,e.line,'Index site L'+e.line);
   }
   if(selected.matched<selected.total)make('p','Partial lexical match; not every query term was found.',detail,'cs-note');
  }
  for(const link of charts.get(selected.id)??[])button('Open '+link.label,detail,()=>document.dispatchEvent(new CustomEvent('documint:api-flow',{detail:{index:link.index}})));
 }
 get('form').onsubmit=e=>{e.preventDefault();run();};
 query.oninput=path.oninput=()=>{clearTimeout(timer);timer=setTimeout(run,120);};
 kind.onchange=language.onchange=run;
 get('clear').onclick=()=>{query.value=kind.value=language.value=path.value='';run();query.focus();};
 get('prev').onclick=()=>{page--;render();};get('next').onclick=()=>{page++;render();};run();
})();`;
const styles=`
#dm-code-search{margin:1rem 0 2rem;padding:16px;border:1px solid var(--jelly-border,#7775);border-radius:14px;background:var(--jelly-surface-strong,transparent)}
.cs-heading,.cs-controls,.cs-query{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.cs-heading{justify-content:space-between}.cs-heading h2{margin:0}.cs-heading span,.cs-note,.cs-count{font-size:.86em;color:var(--text-secondary,inherit)}.cs-form{margin:12px 0}.cs-form label{display:block;margin:0 0 5px}.cs-query input{flex:1;min-width:180px}.cs-controls{margin:8px 0}.cs-controls input{min-width:120px;flex:1}.cs-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.95fr);gap:12px;margin-top:10px}.cs-results{display:grid;gap:6px}.cs-results button{display:block;text-align:left;min-width:0;overflow-wrap:anywhere}.cs-results strong,.cs-results small{display:block}.cs-results small{opacity:.8}.cs-match{display:inline-block;font-size:.75em;color:var(--accent,#559add);margin-top:4px}.cs-detail{min-width:0;padding:12px;border:1px solid var(--jelly-border,#7775);border-radius:8px;overflow-wrap:anywhere}.cs-detail h3{margin-top:5px}.cs-detail>a{display:block;margin:6px 0}.cs-detail>button{margin:8px 5px 0 0}.cs-evidence>div{display:flex;justify-content:space-between;gap:8px;border-bottom:1px solid var(--jelly-border,#7775);padding:5px 0}.cs-evidence a{white-space:nowrap;font-size:.85em}#dm-code-search :is(input,select,button){font:inherit;color:inherit;background:var(--bg-secondary,transparent);border:1px solid var(--jelly-border,#888);border-radius:7px;padding:7px 10px;max-width:100%}#dm-code-search button:not(:disabled){cursor:pointer}#dm-code-search .cs-results [aria-pressed=true]{border-color:var(--accent,#5099f0);outline:1px solid var(--accent,#5099f0)}#dm-code-search .cs-query button[type=submit]{background:#2456cb;color:white}#dm-code-search button:disabled{opacity:.5}@media(max-width:800px){.cs-grid{grid-template-columns:1fr}}
`;
