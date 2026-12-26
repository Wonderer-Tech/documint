import type { Node } from "web-tree-sitter";
import { ComplexityAccumulator,collectComplexityMetrics,safeRoutineName,unavailableComplexity,type DecisionKind,type ComplexityFacts } from "./complexity";

const routineTypes=new Set([
  "function_definition","function_declaration","function_item","method_declaration","method","singleton_method",
  "constructor_declaration","local_function_statement","function_statement","mixin_statement","init_declaration",
  "secondary_constructor","operator_declaration","destructor_declaration","lambda_expression","lambda","lambda_literal",
  "anonymous_function","anonymous_function_creation_expression","closure_expression","func_literal","function_expression",
  "arrow_function","lambda_function","anonymous_function_definition","lambda_literal","method_definition",
]);
const branchTypes=new Set(["if","unless","if_modifier","unless_modifier","if_statement","if_expression","elif_clause","elsif","else_if_clause","guard_statement","conditional_expression","ternary_expression","if_clause"]);
const loopTypes=new Set(["while_statement","while_expression","for_statement","for_expression","enhanced_for_statement","for_in_statement","foreach_statement","foreach_expression","for_each_statement","while","until","loop_expression","do_statement","do_while_statement","repeat_while_statement","for_in_expression","each_statement","c_style_for_statement","for_in_clause"]);
const switchTypes=new Set(["switch_statement","switch_expression","expression_switch_statement","type_switch_statement","match_statement","match_expression","when_expression","case","select_statement"]);
const armTypes=new Set(["match_arm","when_entry","case_clause","case_statement","switch_label","switch_section","expression_case","type_case","when","case_item","switch_entry","switch_expression_arm","communication_case"]);
const catchTypes=new Set(["catch_clause","except_clause","except_group_clause","rescue","catch_block","catch_expression"]);
const shortNodes=new Set(["binary_expression","binary","boolean_operator","infix_expression","logical_expression","conjunction_expression","disjunction_expression","nil_coalescing_expression","list","augmented_assignment","assignment_expression"]);
const shortTokens=new Set(["&&","||","and","or","??","&&=","||=","??="]);
const line=(n:Node)=>n.startPosition.row+1;
function name(n:Node):string{
  let d=n.childForFieldName("name")??n.childForFieldName("declarator")??n.namedChildren.find(c=>c.type==="name");
  while(d&&d.childForFieldName("declarator"))d=d.childForFieldName("declarator") ?? undefined;
  if(d?.type==="qualified_identifier"){
    const scope=d.childForFieldName("scope")?.text,part=d.childForFieldName("name")?.text;
    if(scope&&part)return safeRoutineName(scope+"::"+part);
  }
  if(d&&d.endIndex-d.startIndex<=120)return safeRoutineName(d.text);
  const parent=n.parent;
  const lhs=parent?.childForFieldName("left")??parent?.childForFieldName("name");
  return lhs&&lhs.endIndex-lhs.startIndex<=120?safeRoutineName(lhs.text):"Anonymous routine";
}
function isRoutine(n:Node,language:string):boolean{
  if(language==="ruby"&&(n.type==="do_block"||n.type==="block")&&n.parent?.type==="call")return true;
  if(!routineTypes.has(n.type))return false;
  if(["function_declaration","method_declaration"].includes(n.type)){
    return !!n.childForFieldName("body")||n.namedChildren.some(c=>["function_body","arrow_expression_clause","block","compound_statement"].includes(c.type));
  }
  return true;
}
function isDefault(n:Node):boolean{
  if(n.children.some(c=>["default","default_keyword","else"].includes(c.type)))return true;
  const pattern=n.childForFieldName("pattern")??n.childForFieldName("value");
  if(pattern&&pattern.endIndex-pattern.startIndex<=5&&["*","_","default","else"].includes(pattern.text.trim()))return true;
  const first=n.firstChild;
  return first?.type==="default"||first?.type==="else"||first?.type==="_";
}
function switchNode(n:Node,language:string){
  return switchTypes.has(n.type)||n.type==="case_statement"&&language==="shell";
}
function arm(n:Node,language:string){
  if(!armTypes.has(n.type)||n.type==="case_statement"&&language==="shell")return false;
  // Java's switch labels are counted, not their containing groups. A
  // wildcard arm is not an extra branch, but a guarded wildcard is.
  if(isDefault(n)&&!n.namedChildren.some(c=>["guard","match_condition","when_clause","if_clause"].includes(c.type)))return false;
  return true;
}
function shortCount(n:Node,language:string):number{
  if(!shortNodes.has(n.type))return 0;
  return n.children.filter(c=>{
    const token=!c.isNamed?c.type:["operator","operator_identifier"].includes(c.type)&&c.endIndex-c.startIndex<=3?c.text:"";
    if(["and","or"].includes(token)&&!["python","ruby","php","scss","cpp"].includes(language))return false;
    return shortTokens.has(token);
  }).length;
}
export function analyzeTreeComplexity(root:Node,language:string):ComplexityFacts{
  if(root.hasError)return unavailableComplexity("Parser reported incomplete or unsupported syntax.");
  const module=new ComplexityAccumulator("Module scope","module",1,1,root.endPosition.row+1),all=[module];
  const stack:{node:Node;acc:ComplexityAccumulator;depth:number}[]=[{node:root,acc:module,depth:0}];
  while(stack.length){
    const {node:n}=stack[stack.length-1];let {acc,depth}=stack.pop()!;
    if(n.isExtra||n.type.includes("comment"))continue;
    if(isRoutine(n,language)){
      acc=new ComplexityAccumulator(name(n),"routine",line(n),n.startPosition.column+1,n.endPosition.row+1);
      all.push(acc);depth=0;
    }
    let kind:DecisionKind|undefined,control=false;
    if(branchTypes.has(n.type)&&!(language==="scss"&&n.type==="if_statement")){kind="branch";control=true;}
    else if(loopTypes.has(n.type)){kind="loop";control=true;}
    else if(catchTypes.has(n.type)){kind="catch";control=true;}
    else if(switchNode(n,language))control=true;
    else if(arm(n,language))kind="case";
    if(kind)acc.add(kind,line(n));
    const sc=shortCount(n,language);if(sc)acc.add("short-circuit",line(n),sc);
    const next=depth+(control?1:0);acc.depth(next);
    const children=n.namedChildren;
    for(let i=children.length-1;i>=0;i--){
      const c=children[i];
      const isChain=branchTypes.has(n.type)&&branchTypes.has(c.type)&&
        (n.childForFieldName("alternative")?.id===c.id||["elif_clause","elsif","else_if_clause"].includes(c.type)||
          (["swift","kotlin"].includes(language)&&n.children.some(x=>x.type==="else"&&x.endIndex<=c.startIndex&&n.children.every(y=>y.id===x.id||y.id===c.id||y.startIndex<x.endIndex||y.startIndex>=c.startIndex))));
      // Rust/C++ represent an else-if through an else_clause wrapper.
      const elseWrapper=branchTypes.has(n.type)&&c.type==="else_clause"&&c.namedChildren.length===1&&branchTypes.has(c.namedChildren[0].type);
      stack.push({node:c,acc,depth:isChain||elseWrapper?depth:next});
    }
  }
  return collectComplexityMetrics("Tree-sitter AST ("+language+")",all);
}
