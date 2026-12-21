import type { Node } from "web-tree-sitter";
import { controlFlow, type Step } from "./flowGraph";
import type { Flow } from "./sourceFlows";

const functions = new Set([
  "function_definition", "function_declaration", "function_item", "method_declaration",
  "method", "singleton_method", "constructor_declaration", "local_function_statement",
  "function_statement", "mixin_statement", "init_declaration", "secondary_constructor",
  "operator_declaration", "destructor_declaration",
]);
const blocks = new Set(["block", "compound_statement", "statement_list", "body_statement",
  "statements", "function_body", "then", "else", "else_clause", "do_group", "do", "program"]);
const loops = new Set(["while_statement", "while_expression", "for_statement", "for_expression",
  "enhanced_for_statement", "for_in_statement", "foreach_statement", "for_each_statement",
  "while", "until", "loop_expression", "do_statement", "do_while_statement", "repeat_while_statement",
  "for_in_expression", "each_statement", "c_style_for_statement"]);
const decisions = new Set(["if", "unless", "if_modifier", "unless_modifier", "if_statement",
  "if_expression", "elif_clause", "elsif", "else_if_clause", "guard_statement", "if_clause",
  "conditional_expression", "ternary_expression"]);
const field = (n: Node, key: string) => n.childForFieldName(key);
const children = (n: Node) => n.namedChildren.filter((c): c is Node =>
  !!c && !c.isExtra && !c.type.includes("comment"));
const line = (n: Node) => n.startPosition.row + 1;

// Render a small, literal-free summary. Command arguments, comments, string
// contents and numeric payloads never become part of the diagram data.
function summary(root: Node): string {
  const pieces: string[] = [];
  let budget = 70;
  function visit(n: Node) {
    if (--budget < 0 || n.isExtra) return;
    if (n.type === "argument_list" && n.parent?.type === "return") {
      for (const child of children(n)) visit(child);
    } else if (/string|heredoc|char_literal|quoted|regex|comment|argument_list|value_arguments|^arguments$/.test(n.type)) {
      pieces.push(/argument/.test(n.type) ? "()" : "…");
    } else if (n.type === "command") {
      const cmd = field(n, "name");
      pieces.push(cmd && /^[\w./-]+$/.test(cmd.text) ? cmd.text : "Command");
    } else if (!n.childCount) {
      if (n.endIndex - n.startIndex > 70) return;
      const value = n.text.trim();
      if (/^\d/.test(value)) pieces.push(value.length <= 6 ? value : "…");
      else if (/^[\p{L}_$][\p{L}\p{N}_$?!]*$|^[.<>!=+-]{1,3}$|^(&&|\|\||::|->|%)$/u.test(value)) pieces.push(value);
    } else {
      for (let i = 0; i < n.childCount && budget > 0; i++) visit(n.child(i)!);
    }
  }
  visit(root);
  return pieces.join(" ").replace(/ (\(\)|\.)/g, "$1").replace(/([.!$]) /g, "$1").slice(0, 120)
    || root.type.replace(/_/g, " ");
}

function nameOf(n: Node) {
  let name = field(n, "name") ?? field(n, "declarator") ?? children(n).find(c => c.type === "name");
  while (name && field(name, "declarator")) name = field(name, "declarator")!;
  return name ? summary(name) : n.type.split("_")[0];
}

function lower(n: Node, language: string, depth = 0): Step[] {
  const at = line(n);
  const opaque = (): Step[] => [{ line: at, label: "See source · " + n.type.replace(/_/g, " "), exit: "return" }];
  if (depth > 48 || n.isError) return opaque();
  const type = n.type;
  if (functions.has(type) || n.isExtra || type === "empty_statement") return [];
  const parts = children(n);
  const sub = (child?: Node | null): Step[] => child ? lower(child, language, depth + 1) : [];
  const sequence = (items: Node[]) => items.slice(0, 50).flatMap(sub);
  const body = field(n, "body");
  if (blocks.has(type)) return sequence(parts);
  if (type === "expression_statement" && parts.length === 1) return sub(parts[0]);
  if (type === "if_statement" && language === "scss") {
    const [first, ...rest] = parts;
    if (!first) return opaque();
    const test = children(first)[0];
    return [{ label: test ? summary(test) : "If", line: at, branches: [
      { label: "Yes", steps: sub(children(first)[1]) }, { label: "No", steps: sequence(rest) },
    ] }];
  }
  if ((type.startsWith("return") || type === "arrow_expression_clause" ||
      type === "control_transfer_statement" && n.firstChild?.text === "return") &&
      parts.length === 1 && decisions.has(parts[0].type)) {
    const branches = sub(parts[0]);
    for (const branch of branches[0]?.branches ?? []) {
      branch.steps.push({ label: "Return", line: at, exit: "return" });
    }
    return branches;
  }
  if (decisions.has(type)) {
    const pythonTernary = type === "conditional_expression" && language === "python";
    const condition = field(n, "condition") ?? parts[pythonTernary ? 1 : 0];
    if (!condition) return opaque();
    const alternatives = parts.filter(p => /^(else_clause|elif_clause|else_if_clause|elsif)$/.test(p.type));
    let yes = language === "shell" ? [] : sub(field(n, "consequence") ?? body ?? parts[pythonTernary ? 0 : 1]);
    let no = alternatives.length ? [] : sub(field(n, "alternative") ?? parts.find((p,i) => i >= 2 && p.type !== "else"));
    if (language === "shell") {
      const then = n.children.find(c => c?.type === "then");
      yes = sequence(parts.filter(p => p.startIndex >= (then?.endIndex ?? condition.endIndex) && !alternatives.includes(p)));
    }
    if (alternatives.length) {
      no = [];
      for (const alternative of alternatives.reverse()) {
        const next = sub(alternative);
        if (next[0]?.branches?.[1] && no.length) next[0].branches[1].steps = no;
        no = next;
      }
    }
    if (type.startsWith("unless")) [yes, no] = [no, yes];
    if (type === "guard_statement") [yes, no] = [[], sub(parts[parts.length-1])];
    return [{ label: summary(condition), line: at, branches: [{ label: "Yes", steps: yes }, { label: "No", steps: no }] }];
  }
  if (loops.has(type)) {
    const block = body ?? parts.find(p => blocks.has(p.type)) ?? parts[parts.length-1];
    if (!block) return opaque();
    const clause = parts.find(p => p.type === "for_clause") ?? n;
    const init = field(clause, "initializer") ?? field(clause, "init");
    const update = field(clause, "update");
    const test = field(clause, "condition");
    const iterable = field(n, "right") ?? field(n, "value") ?? parts.find(p => p.id !== block?.id);
    const infinite = type === "loop_expression" || (type === "for_statement" && !test &&
      (["c", "cpp", "java", "csharp"].includes(language) || language === "go" && !iterable));
    const label = infinite ? "Loop" : test ? summary(test) : iterable && language === "go" && iterable.type !== "range_clause" ? summary(iterable) : iterable ? "Next · " + summary(iterable) : "Next iteration";
    return [...sub(init), { label, line: at, loop: sub(block), always: infinite,
      update: update ? { line: line(update), label: summary(update) } : undefined,
      postTest: /^(do_|repeat_)/.test(type) }];
  }
  if (type === "try_statement" || type === "try_expression") {
    if (parts.some(p => /finally|else_clause/.test(p.type))) return opaque();
    const catches = parts.filter(p => /catch|except/.test(p.type));
    if (!catches.length) return opaque();
    const cases = catches.map(c => ({ label: "L" + line(c), steps: sub(field(c, "body") ?? c.lastNamedChild) }));
    return [{ label: "Try", line: at, attempt: sub(body ?? parts[0]),
      handler: [{ label: "Catch", line: line(catches[0]), branches: cases }] }];
  }
  if (/^(switch_statement|switch_expression|expression_switch_statement|type_switch_statement|case_statement|case|match_statement|match_expression|when_expression)$/.test(type)) {
    const arms = (body ? children(body) : parts).filter(p =>
      /^(match_arm|when_entry|case_clause|case_statement|default_statement|switch_block_statement_group|switch_rule|switch_section|expression_case|type_case|default_case|when|else|case_item|switch_entry)$/.test(p.type));
    if (!arms.length || arms.length > 40) return opaque();
    const branches = arms.map((arm,i) => {
      const value = field(arm, "value");
      const content = children(arm);
      const fallback = /^(default|else|_)(?:\W|$)/.test(arm.text.trim()) ||
        arm.type === "case_item" && value?.text === "*" || arm.type === "case_clause" && /^case\s+_/.test(arm.text);
      const label = fallback ? "Default" : "Case " + (i+1);
      const block = field(arm, "consequence") ?? field(arm, "body");
      if (block || /^(match_arm|when_entry)$/.test(arm.type)) return { label, steps: sub(block ?? arm.lastNamedChild) };
      const statements = content.filter(p => p.id !== value?.id && !/^(switch_label|.*_pattern|switch_case|switch_default)$/.test(p.type));
      return { label, steps: sequence(statements) };
    });
    if (!branches.some(b => b.label === "Default") && !["rust","scala"].includes(language)) {
      branches.push({ label: "Other", steps: [] });
    }
    const subject = field(n,"value") ?? field(n,"condition") ?? field(n,"subject") ?? parts[0];
    return [{ label: "Match " + summary(subject), line: at, branches, selection: true,
      fallthrough: ["c","cpp","php","java"].includes(language) && !arms.some(a => a.type === "switch_rule") }];
  }
  if (type === "declaration" && (language === "css" || language === "scss")) {
    const property = parts[0]?.text ?? "Property";
    return [{ label: property, line: at, exit: property === "result" ? "return" : undefined }];
  }
  const op = type === "command" ? field(n, "name")?.text : type === "control_transfer_statement" ?
    n.firstChild?.text : type.split("_")[0];
  const text = summary(n);
  const label = op === "return" && !/^return\b/i.test(text) ? "Return " + text : text;
  if (op === "return" || op === "exit" && type === "command") return [{ label, line: at, exit: "return" }];
  if (op === "raise" || op === "throw") return [{ label, line: at, exit: "throw" }];
  if (op === "break" || op === "continue" || type === "next") return [{ label, line: at, exit: op === "break" ? "break" : "continue" }];
  if (/^(goto|switch|labeled)/.test(type)) return opaque();
  return [{ label, line: at }];
}

export function treeFlows(root: Node, path: string, language: string): Flow[] {
  const result: Flow[] = [];
  for (const n of root.descendantsOfType([...functions])) {
    if (result.length >= 100) break;
    const body = field(n, "body") ?? children(n).find(c => blocks.has(c.type) || c.type === "arrow_expression_clause");
    if (!body) continue;
    result.push(controlFlow(path, nameOf(n), line(n), lower(body, language)));
  }
  if (language === "css") {
    for (const rule of root.descendantsOfType("at_rule")) {
      const name = /^@function\s+(--[\w-]+)/i.exec(rule.text)?.[1];
      const body = children(rule).find(child => child.type === "block");
      if (body && name) result.push(controlFlow(path, name, line(rule), lower(body, language)));
      if (result.length >= 100) break;
    }
  }
  if (language === "shell" && !result.length && children(root).length) {
    result.push(controlFlow(path, "Shell script", 1, lower(root, language)));
  }
  return result;
}
