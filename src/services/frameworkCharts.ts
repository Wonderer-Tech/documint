import type { MongoOperation } from "../analyzer/mongoEvidence";
import type {ProjectAnalysis} from "../analyzer/sourceAnalyzer";
import type {Flow,FlowNode} from "../analyzer/sourceFlows";
import type {ApiExplorer} from "./apiExplorer";

type Chart=Flow & {group:string};
type Link={from:string;to:string;label:string};
export function* frameworkCharts(project:ProjectAnalysis, api:ApiExplorer, mongo: readonly MongoOperation[] = []):Generator<Chart>{
  const graph=project.callGraph;
  if(!graph)return;
  const nodes=new Map<string,FlowNode>();
  for(const fn of graph.functions)nodes.set(fn.id,{label:(fn.serverAction?"Server action · ":"")+fn.name,
    path:fn.path,line:fn.line,kind:"action",callId:fn.id});
  const render:Link[]=[],calls:Link[]=[];
  for(const edge of graph.edges){
    if(edge.sites.some(s=>s.render))render.push({...edge,label:"renders"});
    if(edge.sites.some(s=>!s.render))calls.push({...edge,label:"calls"});
  }
  // Keep graph pages connected and give each child its own navigable root.
  function* pages(group:string,roots:Set<string>,links:Link[]):Generator<Chart>{
    const outgoing=new Map<string,Link[]>();
    for(const link of links){
      if(!outgoing.has(link.from))outgoing.set(link.from,[]);
      outgoing.get(link.from)!.push(link);
    }
    for(const root of roots){
      const first=nodes.get(root);
      if(!first)continue;
      const ids=[root],index=new Map([[root,0]]),edges:Flow["edges"]=[];
      let limited=false;
      const added = new Set<Link>();
      const include = (link: Link) => {
        if (!nodes.has(link.to) || added.has(link)) return;
        if (edges.length >= 36 || (!index.has(link.to) && ids.length >= 24)) {
          limited = true;
          return;
        }
        if (!index.has(link.to)) {
          index.set(link.to, ids.length);
          ids.push(link.to);
        }
        added.add(link);
        edges.push({ from: index.get(link.from)!, to: index.get(link.to)!, label: link.label });
      };
      if (group === "Form workflow") {
        // Preserve short, evidenced paths to writes before filling a preview
        // with incidental validation, formatting and rendering helpers.
        const queue = [root];
        const predecessor = new Map<string, Link>();
        let writes = 0;
        for (let i = 0; i < queue.length && writes < 3; i++) {
          for (const link of outgoing.get(queue[i]) ?? []) {
            if (link.to === root || predecessor.has(link.to) || !nodes.has(link.to)) continue;
            predecessor.set(link.to, link);
            queue.push(link.to);
            if (link.label !== "storage write") continue;
            const path = [link];
            let current = link.from;
            while (current !== root) {
              const previous = predecessor.get(current)!;
              path.push(previous);
              current = previous.from;
            }
            if (path.length > 10 ||
                ids.length + path.filter(step => !index.has(step.to)).length > 24 ||
                edges.length + path.filter(step => !added.has(step)).length > 36) continue;
            for (const step of path.reverse()) include(step);
            writes++;
            if (writes >= 3) break;
          }
        }
      }
      for(let i=0;i<ids.length;i++)for(const link of outgoing.get(ids[i])??[]) include(link);
      yield {group,title:first.label+" · "+first.path+":"+first.line+(limited?" · bounded preview":""),
        nodes:ids.map(id=>nodes.get(id)!),edges,functionId:first.callId,journeyLimited:limited};
    }
  }
  yield* pages("React hierarchy",new Set(render.map(e=>e.from)),render);
  const actions=new Set(graph.functions.filter(f=>f.serverAction).map(f=>f.id));
  const forms=new Set<string>();
  for(const entry of graph.entries){
    if(!["Form action","JSX onSubmit"].includes(entry.label))continue;
    nodes.set(entry.id,{label:entry.label,path:entry.path,line:entry.line,kind:"start"});
    forms.add(entry.id);
    for(const target of entry.targets)calls.push({from:entry.id,to:target.id,label:"submit"});
  }
  const routes=api.operations.filter(op=>op.origin==="Next.js"||op.origin==="Express");
  for(const file of project.files)for(const step of file.callFacts?.webSteps??[]){
    const id=JSON.stringify([step.owner,step.line,step.method,step.url,step.database]);
    nodes.set(id,{label:step.database?"DB candidate · "+step.database:step.method+" "+step.url,
      path:step.path,line:step.line,kind:step.database?"end":"action"});
    calls.push({from:step.owner,to:id,label:step.database?"possible storage":"request"});
    if(!step.url)continue;
    if(step.form)forms.add(id);
    const matches=routes.filter(op=>op.method===step.method&&op.mountedPatterns.includes(step.url!));
    if(matches.length===1)for(const handler of matches[0].handlers)
      if(handler.id)calls.push({from:id,to:handler.id,label:"route match"});
  }
  for (const step of mongo) {
    if (!nodes.has(step.owner)) continue;
    const id = JSON.stringify([step.owner, step.line, step.collection, step.method]);
    nodes.set(id, {label: "MongoDB · " + step.collection + "." + step.method,
      path: step.path, line: step.line, kind: "end"});
    calls.push({from: step.owner, to: id, label: /^(?:insert|update|replace|delete|bulkWrite|findOneAnd)/.test(step.method) ? "storage write" : "storage operation"});
  }
  yield* pages("Server actions",actions,calls);
  yield* pages("Form workflow",forms,calls);
}
