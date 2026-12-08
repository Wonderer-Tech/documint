import test from "node:test";
import assert from "node:assert/strict";
import {
  staticOnlyReason, buildHybridPrompt, planHybridBatches, splitHybridInput,
  parseHybridNotes, type HybridInput, type HybridBudget,
} from "../src/services/hybridLocalAi";

const budget: HybridBudget = { contextWindow: 4096, maxOutputTokens: 4096, countTokens: (s) => Math.ceil(s.length / 4) };
const input = (id: number, source: string, language = "typescript"): HybridInput => ({ id, path: `src/file-${id}.ts`, language, source, depth: "standard" });
const marker = (id: number, text: string) => `<!-- DOCUMINT_SEMANTIC_START:${id} -->\n${text}\n<!-- DOCUMINT_SEMANTIC_END:${id} -->`;

test("only demonstrably non-executable inputs bypass AI; unknown or malformed inputs retain analysis", () => {
  assert.ok(staticOnlyReason(input(0, " \n")));
  assert.ok(staticOnlyReason(input(1, '{"enabled":true}', "json")));
  assert.equal(staticOnlyReason(input(2, '{broken}', "json")), undefined);
  assert.equal(staticOnlyReason(input(3, 'export const x = getValue();')), undefined);
  assert.equal(staticOnlyReason(input(4, 'import "./side-effect";')), undefined);
  assert.equal(staticOnlyReason(input(5, 'export type { A } from "./types";\nrun();')), undefined);
  assert.ok(staticOnlyReason(input(6, 'export type { A, B as C } from "./types";')));
  assert.equal(staticOnlyReason(input(7, 'export type { A } from "./types";\nrun();', "javascript")), undefined);
});

test("compact semantic prompt carries the source once and budgets only semantic output", () => {
  const source = 'export function uniqueSymbol() { return 42; }';
  const prompt = buildHybridPrompt([input(1, source)], budget);
  assert.equal(prompt.userPrompt.split(source).length - 1, 1);
  assert.match(prompt.systemPrompt, /do not repeat/i);
  assert.ok(prompt.maxTokens > 200 && prompt.maxTokens < 1000);
  assert.ok(budget.countTokens(prompt.systemPrompt) + budget.countTokens(prompt.userPrompt) + prompt.maxTokens + 500 <= budget.contextWindow);
});

test("adaptive batching keeps every file in order and excludes an oversized file from mixed jobs", () => {
  const files = [input(0, "x".repeat(40)), input(1, "y".repeat(40)), input(2, "z".repeat(40000)), input(3, "w".repeat(40))];
  const batches = planHybridBatches(files, budget);
  assert.deepEqual(batches.map(batch => batch.map(file => file.id)), [[0, 1], [2], [3]]);
});

test("large source splits without omissions, duplicate bytes or broken surrogate pairs", () => {
  const source = "const value = 1;\n".repeat(3000) + "🧪".repeat(9000);
  const parts = splitHybridInput(input(1, source), budget);
  assert.ok(parts.length > 1);
  assert.equal(parts.map(part => part.source).join(""), source);
  let offset = 0;
  for (const part of parts) {
    assert.equal(part.startOffset, offset);
    offset += part.source.length;
    assert.equal(part.endOffset, offset);
    assert.doesNotMatch(part.source, /[\uD800-\uDBFF]$/);
    assert.doesNotMatch(part.source, /^[\uDC00-\uDFFF]/);
    const p = buildHybridPrompt([part], budget);
    assert.ok(budget.countTokens(p.systemPrompt) + budget.countTokens(p.userPrompt) + p.maxTokens + 500 <= budget.contextWindow);
  }
  assert.throws(() => splitHybridInput(input(0, "abc"), { ...budget, contextWindow: 50 }), /context/i);
});

test("only unique complete expected semantic sections are accepted from partial batches", () => {
  const result = parseHybridNotes(`${marker(0, "valid")}\n${marker(2, "first")}\n${marker(2, "duplicate")}\n${marker(99, "unexpected")}\n<!-- DOCUMINT_SEMANTIC_START:1 -->\nincomplete`, [0, 1, 2]);
  assert.deepEqual([...result], [[0, "valid"]]);
  assert.deepEqual([...parseHybridNotes(marker(0, "") + "\n" + marker(1, "good"), [0, 1])], [[1, "good"]]);
});
