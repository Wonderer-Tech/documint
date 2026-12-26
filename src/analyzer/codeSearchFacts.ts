// Parser-derived identifier sites, not source excerpts. Comments, literal
// strings, numeric literals and arbitrary scalar values never enter this index.
import type {Node} from "web-tree-sitter";
export interface CodeSearchFacts {sites:[string,number][];omitted:number;state:"measured"|"unavailable";partial?:boolean}
type RoutineRange={line:number;endLine:number;kind:string};
const MAX_SITES=1600;
export function safeSearchIdentifier(value:string):boolean {
  return value.length<=120&&/^[\p{L}_$][\p{L}\p{M}\p{N}_$-]*$/u.test(value)&&!/[A-Za-z0-9_-]{48,}/.test(value);
}
export class CodeSearchCollector {
  private seen=new Set<string>();
  private ranges:RoutineRange[];
  constructor(ranges:RoutineRange[]=[]){this.ranges=ranges.filter(r=>r.kind==="routine").sort((a,b)=>a.line-b.line||a.endLine-b.endLine);}
  readonly facts:CodeSearchFacts={sites:[],omitted:0,state:"measured"};
  add(name:string,line:number){
    if(!safeSearchIdentifier(name)||!Number.isSafeInteger(line)||line<1)return;
    // Only one representative identifier site per unique routine/file
    // scope is needed by the inverted index. This prevents repeated loop
    // variables from exhausting the incremental cache and evidence budget.
    let best=-1,width=Infinity,tie=false;
    for(let i=0;i<this.ranges.length;i++){
      const r=this.ranges[i];if(r.line>line)break;if(r.endLine<line)continue;
      const w=r.endLine-r.line;if(w<width){width=w;best=i;tie=false;}else if(w===width)tie=true;
    }
    const key=name+"\0"+(tie||best<0?"file":best);
    if(this.seen.has(key))return;
    if(this.facts.sites.length>=MAX_SITES){this.facts.omitted++;return;}
    this.seen.add(key);this.facts.sites.push([name,line]);
  }
}
export const unavailableCodeSearch=():CodeSearchFacts=>({sites:[],omitted:0,state:"unavailable"});
export function collectTreeSearch(root:Node,ranges:RoutineRange[]=[]):CodeSearchFacts {
  if(root.hasError)return unavailableCodeSearch();
  const collector=new CodeSearchCollector(ranges);
  const cursor=root.walk();
  try {
    do {
      const type=cursor.nodeType;
      // JSON/YAML mapping keys are schema names, not arbitrary values.
      if(type==="pair"||type==="block_mapping_pair"||type==="flow_pair"){
        const key=cursor.currentNode.childForFieldName("key");
        if(key&&key.endIndex-key.startIndex<=120)collector.add(key.text.replace(/^["']|["']$/g,""),key.startPosition.row+1);
      }
      // Do not descend into strings, comments, regexes, heredocs or raw text.
      const literal=/string|comment|heredoc|regex|raw_text|text_content|scalar|literal/i.test(type);
      if(!literal&&/^(?:identifier|[a-z_]+_identifier|name|tag_name|attribute_name|class_name|id_name|property_name|field_name|type_name|variable_name|constant|symbol|keyword_identifier)$/.test(type)){
        const n=cursor.currentNode;
        if(n.namedChildCount===0)collector.add(n.text,n.startPosition.row+1);
      }
      if(!literal&&cursor.gotoFirstChild())continue;
      while(!cursor.gotoNextSibling()){
        if(!cursor.gotoParent())return collector.facts;
      }
    }while(true);
  }finally{cursor.delete();}
}
