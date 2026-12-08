import type { MindMapData, MindMapNode } from "./mindMapModel";
import { escapeMarkdownPlainText } from "./markdownEscaping";
import { relativeSourceHref } from "./sourceLink";

/** A readable outline; the interactive graph and its JSON stay in HTML. */
export function renderMindMapMarkdown(data: MindMapData): string {
  const tree = data.ai ?? data.local;
  const lines = [
    "## Project Map",
    "",
    data.ai
      ? "AI interpretation with source references checked against the scanned project. Labels and explanations still need human review."
      : "Source map grouped by actual project modules and files. No AI interpretation is used.",
    "",
    `${tree.mappedFileCount} of ${data.files.length} scanned files are represented in this map. Choose HTML or Both output to explore search, source details, zoom, and image export.`,
    "",
  ];
  if (data.notice) lines.push(escapeMarkdownPlainText(data.notice), "");

  let rendered = 0;
  const maxNodes = 48;
  function append(node: MindMapNode, depth: number): void {
    if (rendered >= maxNodes) return;
    rendered++;
    const source = node.sources[0];
    const reference = source
      ? ` — [${escapeMarkdownPlainText(source.path)}${source.line ? `:${source.line}` : ""}](${relativeSourceHref(source.path, source.line)})`
      : "";
    lines.push(`${"  ".repeat(depth)}- **${escapeMarkdownPlainText(node.label)}**${reference}`);
    if (node.description) {
      lines.push(`${"  ".repeat(depth + 1)}${escapeMarkdownPlainText(node.description)}`);
    }
    for (const child of node.children) append(child, depth + 1);
  }
  append(tree.root, 0);
  if (rendered < tree.nodeCount) {
    lines.push("", `This compact outline shows ${rendered} of ${tree.nodeCount} map nodes. Choose HTML or Both output for the complete generated map.`);
  }
  if (tree.omittedFileCount > 0) {
    lines.push("", `${tree.omittedFileCount} scanned files are outside this map's bounded view; the report's file documentation remains available.`);
  }
  return lines.join("\n");
}
