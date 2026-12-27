// The Node D2 worker resolves its WASM files relative to its own directory.
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("dist/d2", { recursive: true });
for (const item of ["dist/node-cjs", "dist/wasm", "LICENSE.txt", "THIRD_PARTY_NOTICES.txt"]) {
  cpSync("node_modules/@d2lang/d2/" + item, "dist/d2/" + item, { recursive: true });
}

// Keep grammars out of the generated report. Only the extension loads them.
const parsers = "dist/parsers";
mkdirSync(parsers, { recursive: true });
// The upstream CJS and WASM both contain relative sourceMappingURL records.
// Keep their original maps adjacent so the Extension Development Host debugger
// never tries to read an asset omitted by our packaging step.
for (const file of ["web-tree-sitter.cjs", "web-tree-sitter.cjs.map",
  "web-tree-sitter.wasm", "web-tree-sitter.wasm.map", "LICENSE"]) {
  cpSync("node_modules/web-tree-sitter/" + file, parsers + "/" + file);
}
const repomix = "node_modules/@repomix/tree-sitter-wasms";
cpSync(repomix + "/LICENSE", parsers + "/LICENSE-repomix");
for (const lang of ["c", "cpp", "c_sharp", "css", "go", "java", "kotlin", "php", "python", "ruby", "rust", "swift"]) {
  const file = "tree-sitter-" + lang + ".wasm";
  cpSync(repomix + "/out/" + file, parsers + "/" + file);
}
for (const lang of ["bash", "graphql", "html", "json", "prisma", "scala", "scss", "sql", "xml", "yaml"]) {
  const dir = "node_modules/@lumis-sh/wasm-" + lang;
  const file = "tree-sitter-" + lang + ".wasm";
  cpSync(dir + "/" + file, parsers + "/" + file);
  cpSync(dir + "/LICENSE", parsers + "/LICENSE-" + lang);
}

// The pinned Node worker evaluates the Go bootstrap with Function(source).
// Load the same bundled bootstrap as a CommonJS module instead, including
// when the host disables dynamic JS.
import { readFileSync, writeFileSync } from "node:fs";
function adaptRuntime(file, pattern, replacement) {
  const path = "dist/d2/dist/node-cjs/" + file;
  const source = readFileSync(path, "utf8");
  if (!pattern.test(source)) throw Error("Review D2 runtime adapter after dependency upgrade: " + file);
  writeFileSync(path, source.replace(pattern, replacement));
}
adaptRuntime("worker.js", /Function\(\w+\)\.call\(globalThis\)/, '(globalThis.crypto ??= require("node:crypto").webcrypto, require("../wasm/wasm_exec.js"))');
