import type { Node } from "web-tree-sitter";
import { credentialLiteral, emptySecurity, MAX_DIRECT_SECURITY, type SecurityFacts } from "./securityFacts";

const literals=new Set(["string","string_literal","string_value","string_scalar","string_content","encapsed_string","raw_string_literal","interpreted_string_literal","simple_string","double_quote_scalar","single_quote_scalar","plain_scalar","string_fragment","verbatim_string_literal","line_string_literal"]);
const pairs=new Set(["assignment","assignment_expression","variable_declarator","init_declarator","let_declaration","variable_declaration","const_spec","var_spec","short_var_declaration","pair","block_mapping_pair","flow_pair","field_declaration","property_declaration","property_initializer","named_argument","attribute"]);
function textValue(n:Node):string|undefined{
  if(n.endIndex-n.startIndex>65536)return;
  if(n.descendantsOfType(["interpolation","string_interpolation","template_substitution","interpolated_expression","interpolation_expression","variable_name"]).length)return;
  const text=n.text.trim();
  if(/^(?:fr|rf|f)["']/i.test(text))return;
  if(/^(?:[rbu]+)?["']/i.test(text)){
    const stripped=text.replace(/^(?:[rbu]+)?(?:"""|'''|"|')/i,"").replace(/(?:"""|'''|"|')$/,"");
    return stripped;
  }
  if(text.startsWith("`")&&text.endsWith("`"))return text.slice(1,-1);
  return text;
}
const keyName=(n:Node|undefined)=>n&&n.endIndex-n.startIndex<=160?textValue(n)?.replace(/^\$/,""):undefined;
function unwrap(n:Node):Node{
  for(let i=0;i<4&&["block_node","flow_node","expression_list","literal","initializer_expression","variable_initializer"].includes(n.type)&&n.namedChildren.length===1;i++)n=n.namedChildren[0];
  return n;
}
export function analyzeTreeSecurity(root:Node,path:string,language:string):SecurityFacts{
  if(root.hasError)return emptySecurity("unavailable","Tree-sitter","Incomplete syntax; security literal checks not published.");
  const result=emptySecurity("limited","Tree-sitter syntax ("+language+")","Literal credential checks only; cross-function taint analysis is not measured for this grammar.");
  const seen=new Set<string>(),stack=[root];
  function add(n:Node,name?:string){
    const value=textValue(n);
    if(!credentialLiteral(value,name))return;
    const id=n.startPosition.row+":"+n.startPosition.column;
    if(seen.has(id))return;seen.add(id);
    if(result.direct.length>=MAX_DIRECT_SECURITY){result.omitted++;return;}
    result.direct.push({path,line:n.startPosition.row+1,column:n.startPosition.column+1,rule:"hardcoded-credential",label:"Credential-like literal (value redacted)"});
  }
  while(stack.length){
    const n=stack.pop()!;
    if(n.isExtra||n.type.includes("comment"))continue;
    if(pairs.has(n.type)){
      const key=n.childForFieldName("name")??n.childForFieldName("left")??n.childForFieldName("key")??n.childForFieldName("pattern")??n.childForFieldName("declarator");
      const value=n.childForFieldName("value")??n.childForFieldName("right")??n.childForFieldName("initializer");
      if(key&&value){
        const v=unwrap(value),k=unwrap(key);
        if(literals.has(v.type))add(v,keyName(k));
      }
    }
    if(literals.has(n.type)&&!n.parent?.type.includes("comment")){
      // Named candidate checks above; here only recognizable token/key
      // formats, not arbitrary source text or names.
      add(n);
      continue;
    }
    for(const c of n.namedChildren)stack.push(c);
  }
  return result;
}
