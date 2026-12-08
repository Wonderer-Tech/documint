import * as vscode from "vscode";

async function readOptionalProjectFile(
  workspaceFolder: vscode.WorkspaceFolder,
  names: string[],
): Promise<string | undefined> {
  for (const name of names) {
    const uri = vscode.Uri.joinPath(workspaceFolder.uri, name);
    try {
      const content = await vscode.workspace.fs.readFile(uri);
      return Buffer.from(content).toString("utf-8");
    } catch {
      // Optional project metadata/build file. Try the next known casing.
    }
  }
  return undefined;
}

export async function readProjectInputs(workspaceFolder: vscode.WorkspaceFolder) {
  const [readme, makefile, dockerfile] = await Promise.all([
    readOptionalProjectFile(workspaceFolder, ["README.md", "README.MD", "readme.md"]),
    readOptionalProjectFile(workspaceFolder, ["Makefile", "makefile"]),
    readOptionalProjectFile(workspaceFolder, ["Dockerfile", "dockerfile"]),
  ]);
  return { readme, makefile, dockerfile };
}
