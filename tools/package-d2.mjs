// The isolated D2 process resolves its WASM files relative to its own directory.
import { cpSync, mkdirSync } from "node:fs";
mkdirSync("dist/d2", { recursive: true });
for (const item of ["dist/wasm", "LICENSE.txt", "THIRD_PARTY_NOTICES.txt"]) {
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

cpSync("tools/d2-process.cjs","dist/d2/d2-process.cjs");

// Keep CPU-heavy source analysis, layout scheduling and rendering off the extension host.
import { build, context } from "esbuild";
const local = {entryPoints: ["tools/local-process.ts"], bundle: true, platform: "node",
  format: "cjs", outfile: "dist/local-process.cjs"};
if (process.argv.includes("--watch")) {
  const extension = {...local, entryPoints: ["src/extension.ts"], external: ["vscode"],
    outfile: "dist/extension.js", logLevel: "info"};
  await Promise.all([local, extension].map(async options => (await context(options)).watch()));
} else {
  await build(local);
}
