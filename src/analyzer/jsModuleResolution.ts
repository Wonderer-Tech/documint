import { posix } from "node:path";

// Conservative relative ESM resolution shared by static call/data graphs.
// Alias targets must also belong to the parsed selection.
export function relativeModulePath(path: string, source: string, workspacePaths: ReadonlySet<string>,
  parsedPaths: ReadonlySet<string>, aliases?:Record<string,string>): string | undefined {
  const alias=aliases?.[JSON.stringify([path,source])];
  if(alias)return parsedPaths.has(alias)?alias:undefined;
  if (!source.startsWith("./") && !source.startsWith("../")) return;
  const base = posix.normalize(posix.join(posix.dirname(path), source));
  if (workspacePaths.has(base)) return parsedPaths.has(base) ? base : undefined;
  const extensions = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];
  const emitted: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };
  const ext = posix.extname(base);
  const candidates = ext in emitted ? emitted[ext].map(e => base.slice(0, -ext.length) + e) :
    extensions.flatMap(e => [base + e, posix.join(base, "index" + e)]);
  const matches = candidates.filter(p => workspacePaths.has(p));
  return matches.length === 1 && parsedPaths.has(matches[0]) ? matches[0] : undefined;
}
