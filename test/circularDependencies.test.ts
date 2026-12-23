import test from "node:test";
import assert from "node:assert/strict";
import { circularComponents } from "../src/analyzer/circularDependencies";
test("resolved dependency SCCs exclude acyclic and unknown paths", () => {
  const edges = [["a","b"],["b","a"],["b","c"],["c","d"],["d","c"],["e","e"],["a","b"],["f","missing"],["missing","f"]].map(([from,to]) => ({from,to}));
  assert.deepEqual(circularComponents(["a","b","c","d","e","f"],edges), [["a","b"],["c","d"],["e"]]);
  assert.deepEqual(circularComponents(["a","b"],[{from:"a",to:"b"}]), []);
});
test("iterative SCC handles twenty thousand vertices", () => {
  const paths = Array.from({length:20000},(_,i)=>String(i));
  assert.equal(circularComponents(paths,paths.map((from,i)=>({from,to:paths[(i+1)%paths.length]})))[0].length,paths.length);
});
