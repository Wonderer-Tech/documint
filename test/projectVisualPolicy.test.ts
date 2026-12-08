import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = [
  readFileSync(join(process.cwd(), "src/services/docGenerator.ts"), "utf8"),
  readFileSync(join(process.cwd(), "src/services/docGeneratorBase.ts"), "utf8"),
].join("\n");

test("project visuals no longer generate the hard-coded DocuMint workflow", () => {
  for (const forbidden of [
    "interface CodeWorkflowStep",
    "interface CodeWorkflowLane",
    "interface CodeWorkflowBlueprint",
    "buildCodeWorkflowBlueprint",
    "generateCodeWorkflowMermaid",
    "generateCodeWorkflowD2",
    "Visual Blueprint: Code Workflow",
    "Editable Code Workflow Diagram",
    "D2 Code Workflow Source",
    "```code-workflow",
  ]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `hard-coded workflow source returned: ${forbidden}`,
    );
  }
});

test("AI architecture delegates to the shared source visual builders", () => {
  assert.match(source, /renderLocalArchitectureDocumentationFromModel\(sourceModel\)/);
  assert.match(source, /buildLocalCodeMapData\(sourceModel\)/);
  assert.doesNotMatch(source, /buildArchitectureBlueprint|generateArchitectureMermaid|loadProjectVisualCache/);
});
