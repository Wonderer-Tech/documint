import type { Node } from "web-tree-sitter";
import { deadFacts,deadUnavailable,deadNotApplicable,type DeadFacts,type DeadSite } from "./deadCode";

// Only explicit sequential statement containers, never generic child lists.
// No cross-branch inference or runtime reachability claims for these grammars.
const containers:Record<string,readonly string[]> = {
  python:["block"],java:["block","constructor_body"],c:["compound_statement"],cpp:["compound_statement"],
  csharp:["block"],go:["block","statement_list"],rust:["block"],php:["compound_statement"],
  ruby:["body_statement","then","do","else"],swift:["statements"],kotlin:["block"],scala:["block"],
  scss:["block"],
};
const abrupt=new Set(["return_statement","throw_statement","raise_statement","break_statement","continue_statement",
  "return_expression","throw_expression","break_expression","continue_expression","return","break","next","redo","retry"]);
const unsafeTypes=new Set(["goto_statement","labeled_statement","label_statement","labeled_expression","named_label",
  "preproc_if","preproc_ifdef","preproc_else","preproc_elif","preproc_def","preproc_function_def"]);
const boundaries=new Set(["rescue","ensure","else","elsif","when","catch_clause","finally_clause","case_statement",
  "case_clause","default_statement","switch_section","switch_label","label","labeled_statement"]);
function transfer(n:Node,language:string):boolean{
  if(abrupt.has(n.type))return true;
  if(n.type==="control_transfer_statement"||n.type==="jump_expression"){
    return n.children.some(c=>!c.isNamed&&["return","throw","break","continue"].includes(c.type));
  }
  if(n.type==="expression_statement"&&n.namedChildren.length===1&&["rust","php","scala","kotlin"].includes(language))
    return transfer(n.namedChildren[0],language);
  return false;
}
export function analyzeTreeDeadCode(root:Node,language:string):DeadFacts{
  const blocks=containers[language];
  if(!blocks)return deadNotApplicable("No reliable executable statement-list reachability rule for this grammar.");
  if(root.hasError)return deadUnavailable("Parser reported incomplete or unsupported syntax.");
  const nodes:Node[]=[root];
  // A jump label can restore reachability; C-family conditional compilation
  // can change source order. Suppress rather than infer across those constructs.
  for(let i=0;i<nodes.length;i++){
    const n=nodes[i];
    if(unsafeTypes.has(n.type))return deadUnavailable("Labels, jumps or conditional compilation require control-flow resolution.");
    for(const c of n.namedChildren)if(!c.isExtra)nodes.push(c);
  }
  const sites:DeadSite[]=[];
  const stack:Node[]=[root];
  while(stack.length){
    const n=stack.pop()!;
    if(n.isExtra||n.type.includes("comment"))continue;
    if(blocks.includes(n.type)){
      let stop:Node|undefined;
      for(const c of n.namedChildren){
        if(c.isExtra||c.type.includes("comment"))continue;
        if(boundaries.has(c.type)){stop=undefined;stack.push(c);continue;}
        if(!stop&&transfer(c,language))stop=c;
        else if(stop){
          // Local declarations in some languages may still introduce names.
          if(!["function_definition","function_declaration","function_item","local_function_statement",
            "method","singleton_method","method_declaration","type_item","class_definition","class_declaration","empty_statement"].includes(c.type)){
            sites.push({kind:"unreachable",name:c.type.replace(/_/g," "),line:c.startPosition.row+1,column:c.startPosition.column+1,
              endLine:c.endPosition.row+1,evidenceLine:stop.startPosition.row+1,
              reason:"Source-level execution cannot reach this statement after an explicit unconditional control transfer in the same statement list. Declarations may still bind."});
            continue;
          }
        }
        stack.push(c);
      }
    }else for(const c of n.namedChildren)stack.push(c);
  }
  return {...deadFacts("Tree-sitter statement lists ("+language+")",sites),reason:"Direct control-transfer rules only; unused bindings are not measured for this language."};
}
