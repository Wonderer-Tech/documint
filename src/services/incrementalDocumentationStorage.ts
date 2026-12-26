import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { IncrementalDocumentation, INCREMENTAL_DOCUMENTATION_CACHE_FILE } from "./incrementalDocumentation";

// Never expose a partially written manifest. The old cache remains usable if
// the extension host stops during a write; unsupported storage fails open.
export async function writeAtomicCache(folder: vscode.Uri, filename: string, content: string): Promise<void> {
  const target = vscode.Uri.joinPath(folder, filename);
  const temporary = vscode.Uri.joinPath(folder, filename + "." + randomUUID() + ".tmp");
  try {
    await vscode.workspace.fs.writeFile(temporary, Buffer.from(content, "utf8"));
    await vscode.workspace.fs.rename(temporary, target, { overwrite: true });
  } catch (error) {
    try { await vscode.workspace.fs.delete(temporary, { recursive: false, useTrash: false }); } catch { /* best effort */ }
    throw error;
  }
}

export async function loadIncrementalDocumentation(folder: vscode.Uri): Promise<IncrementalDocumentation> {
  try {
    const target = vscode.Uri.joinPath(folder, INCREMENTAL_DOCUMENTATION_CACHE_FILE);
    return IncrementalDocumentation.deserialize(Buffer.from(await vscode.workspace.fs.readFile(target)).toString("utf8"));
  } catch {
    return new IncrementalDocumentation();
  }
}

export async function saveIncrementalDocumentation(folder: vscode.Uri, cache: IncrementalDocumentation): Promise<void> {
  if (!cache.dirty) return;
  try {
    const content = cache.serialize();
    if (content !== undefined) {
      await writeAtomicCache(folder, INCREMENTAL_DOCUMENTATION_CACHE_FILE, content);
      cache.dirty = false;
    }
  } catch (error) {
    console.warn("Could not save the incremental documentation cache:", error);
  }
}
