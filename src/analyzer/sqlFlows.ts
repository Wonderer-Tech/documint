import { controlFlow, type Step } from "./flowGraph";
import type { Flow } from "./sourceFlows";

interface Token { word: string; line: number }

// Procedural SQL bodies can be opaque dollar strings or error nodes in
// tree-sitter-sql. Tokenize routine boundaries separately, ignoring comments
// and quoted data. Do not interpret dynamic SQL inside a string.
export function sqlFlows(source: string, path: string): Flow[] {
  const tokens: Token[] = [];
  let line = 1;
  const lexer = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*"|\$\w*\$|[\w]+|\n|[;.<>=!()+*-]/g;
  for (const match of source.matchAll(lexer)) {
    const word = match[0];
    if (!/^(--|\/\*|\n)/.test(word)) tokens.push({ word: /^['"]/.test(word) ? "…" : word, line });
    line += word.split("\n").length - 1;
  }
  const starts: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (/^(function|procedure|proc)$/i.test(tokens[i].word) &&
        /^(create|replace|alter)$/i.test(tokens[i-1]?.word)) starts.push(i);
  }
  const result: Flow[] = [];
  for (let r = 0; r < starts.length && r < 100; r++) {
    let i = starts[r]+1;
    const end = starts[r+1] ?? tokens.length;
    const name = tokens[i+1]?.word === "." ? tokens[i+2] : tokens[i];
    if (!name) continue;
    const peek = () => i < end ? tokens[i].word.toUpperCase() : "";
    const take = () => tokens[i++].word;
    const until = (stop: RegExp) => {
      const words: string[] = [];
      while (i < end && !stop.test(peek())) {
        const word = take();
        if (words.length < 16) words.push(word);
      }
      return words.join(" ");
    };
    until(/^(AS|IS|BEGIN|RETURN)$/);
    if (peek() === "AS" || peek() === "IS") take();
    let delimiter = "";
    if (peek().startsWith("$")) delimiter = take().toUpperCase();
    if (peek() === "DECLARE") until(/^BEGIN$/);
    if (peek() === "BEGIN") take();
    function statements(depth: number): Step[] {
      const steps: Step[] = [];
      while (i < end && depth < 40 && steps.length < 50 && peek() !== delimiter &&
          !/^(END|ELSE|ELSIF|ELSEIF|EXCEPTION)$/.test(peek())) {
        const at = tokens[i].line;
        if (peek() === ";") { take(); continue; }
        if (/^(IF|ELSIF|ELSEIF|WHILE|FOR|LOOP)$/.test(peek())) {
          const op = take().toUpperCase();
          const condition = op === "LOOP" ? "Loop" : until(/^(THEN|DO|LOOP|BEGIN|RETURN|;)$/);
          const single = peek() === "RETURN";
          if (!single && peek()) take();
          if (depth >= 39) return [{ line: at, label: "See SQL source", exit: "return" }];
          const body = statements(depth+1);
          if (/^(IF|ELSIF|ELSEIF)$/.test(op)) {
            const other = peek() === "ELSE" ? (take(), statements(depth+1)) :
              /^(ELSIF|ELSEIF)$/.test(peek()) ? statements(depth+1) : [];
            steps.push({ line: at, label: condition || "Condition", branches: [
              { label: "Yes", steps: body }, { label: "No", steps: other },
            ] });
          } else steps.push({ line: at, label: condition, loop: body, always: op === "LOOP" });
          if (peek() === "END" && !single) {
            take();
            if (/^(IF|LOOP|WHILE|FOR)$/.test(peek())) take();
          }
          continue;
        }
        const op = peek();
        const label = until(/^(;|END|ELSE|\$\w*\$)$/);
        if (!label) break;
        steps.push({ line: at, label, exit: op === "RETURN" ? "return" :
          /^(RAISE|SIGNAL|THROW)$/.test(op) ? "throw" : undefined });
      }
      return steps;
    }
    const steps = statements(0);
    if (steps.length) result.push(controlFlow(path, name.word, name.line, steps));
  }
  return result;
}
