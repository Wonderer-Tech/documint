import type {CodeSearchFacts} from "./codeSearchFacts";
import type { SecurityFacts } from "./securityFacts";
import type { DeadFacts } from "./deadCode";
import type { ComplexityFacts, RoutineComplexity } from "./complexity";
import type { Node } from "web-tree-sitter";
import type { Flow } from "./sourceFlows";
import { analyzeJavaScriptLikeFile } from "./typescriptSourceAnalyzer";
import { controlFlow, type Step } from "./flowGraph";

export function scriptFlows(root: Node, path: string, complexity?: ComplexityFacts[], deadCode?: DeadFacts[], security?:SecurityFacts[],search?:CodeSearchFacts[]): Flow[] {
  const result: Flow[] = [];
  for (const script of root.descendantsOfType(["script_element", "element"])) {
    const tag = script.firstNamedChild;
    if (!tag || !/^<script\b/i.test(tag.text) || /\bsrc\s*=/i.test(tag.text)) continue;
    const mime = /\btype\s*=\s*["']([^"']+)/i.exec(tag.text)?.[1];
    if (mime && !/^(module|(?:text|application)\/(java|ecma|type)script)$/i.test(mime)) continue;
    const body = script.namedChild(1);
    if (!body || !["raw_text","content"].includes(body.type)) continue;
    const offset = body.startPosition.row;
    const content = body.text.replace(/^<!\[CDATA\[/,"").replace(/\]\]>$/,"");
    const parsed = analyzeJavaScriptLikeFile({ path: path + (/typescript/i.test(mime ?? "") ? ".ts" : ".js"), language: "javascript", content });
    if(parsed.searchFacts&&search)search.push({...parsed.searchFacts,sites:parsed.searchFacts.sites.map(([name,line])=>[name,line+offset])});
    if (parsed.complexity && complexity) {
      const relocate = (r: RoutineComplexity) => ({ ...r, line:r.line+offset, endLine:r.endLine+offset, sites:r.sites.map(s=>({...s,line:s.line+offset})) });
      complexity.push({...parsed.complexity,routines:parsed.complexity.routines.map(relocate)});
    }
    if(parsed.deadCode&&deadCode){
      deadCode.push({...parsed.deadCode,exports:undefined,imports:undefined,
        sites:parsed.deadCode.sites.filter(s=>s.kind==="unreachable").map(s=>({...s,line:s.line+offset,endLine:s.endLine+offset,
          column:s.column+(s.line===1?body.startPosition.column:0),evidenceLine:s.evidenceLine===undefined?undefined:s.evidenceLine+offset}))});
    }
    if(parsed.securityFacts&&security)security.push({...parsed.securityFacts,sources:[],sinks:[],
      direct:parsed.securityFacts.direct.map(s=>({...s,path,line:s.line+offset,column:s.column+(s.line===1?body.startPosition.column:0)}))});
    for (const flow of parsed.flows ?? []) {
      if (result.length >= 100) break;
      const nodes = flow.nodes.map(n => ({ ...n, path, line: n.line + offset }));
      result.push({ ...flow, nodes, title: nodes[0].label + " · " + path + ":" + nodes[0].line });
      if (result.length >= 100) break;
    }
  }
  return result;
}

const named = (n: Node) => n.namedChildren.filter((c): c is Node => !!c && !c.isExtra);
function tag(n: Node) {
  return n.firstNamedChild?.firstNamedChild?.text ?? "";
}

export function xsltFlows(root: Node, path: string) {
  function lower(n: Node, depth = 0): Step[] {
    if (depth > 32) return [];
    const content = named(n).find(c => c.type === "content");
    if (!content) return [];
    return named(content).filter(c => c.type === "element").slice(0,50).map(c => {
      const label = tag(c), line = c.startPosition.row+1;
      if (label === "xsl:if") return { label, line, branches: [
        { label: "Yes", steps: lower(c,depth+1) }, { label: "No", steps: [] },
      ] };
      if (label === "xsl:for-each") return { label, line, loop: lower(c,depth+1) };
      return { label, line };
    });
  }
  return root.descendantsOfType("element").filter(n => /^xsl:(template|function)$/.test(tag(n))).slice(0,100)
    .map(n => controlFlow(path, tag(n), n.startPosition.row+1, lower(n)));
}

// Containment, not execution. Keys, tags and schema names only; no values.
export function structureFlow(root: Node, path: string, language: string): Flow | undefined {
  const flow: Flow = { title: path, structure: true, nodes: [
    { label: path.split("/").pop()!, path, line: 1, kind: "start" },
  ], edges: [] };
  function walk(n: Node, parent: number, depth: number) {
    if (depth > 60 || flow.nodes.length >= 36 || n.isExtra || n.isError) return;
    let label: string | undefined;
    switch (n.type) {
      case "pair": case "block_mapping_pair": case "flow_pair":
        label = n.childForFieldName("key")?.text.replace(/^["']|["']$/g, ""); break;
      case "element": case "script_element": case "style_element":
        label = tag(n); break;
      case "model_block": case "enum_block": case "model_field": case "field":
      case "operation_definition": case "object_type_definition": case "field_definition":
      case "fragment_definition": case "input_object_type_definition": case "enum_type_definition":
        label = named(n).find(c => /^(name|identifier)$/.test(c.type))?.text ?? n.type.split("_")[0]; break;
      case "rule_set": label = n.firstNamedChild?.text.replace(/\[.*?\]/g, "[…]"); break;
      case "declaration": label = n.firstNamedChild?.text; break;
      case "statement": if (language === "sql") label = n.firstNamedChild?.type.replace(/_/g," "); break;
      case "block_sequence_item": label = "Item"; break;
      case "object": case "array": if (n.parent?.type === "array") label = n.type; break;
    }
    if (label) {
      const id = flow.nodes.push({ path, label: label.slice(0,80), line: n.startPosition.row+1, kind: "action" })-1;
      flow.edges.push({ from: parent, to: id, label: "" });
      parent = id;
    }
    for (let i=0; i<n.namedChildCount && flow.nodes.length<36; i++) walk(n.namedChild(i)!,parent,depth+1);
  }
  walk(root,0,0);
  if (flow.edges.length) return flow;
}
