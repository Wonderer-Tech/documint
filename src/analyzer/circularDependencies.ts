// Iterative Kosaraju: O(V + E) traversal, without recursive stack growth.
export function circularComponents(paths: readonly string[], edges: readonly {from: string; to: string}[]) {
  const graph = new Map([...new Set(paths)].map(p => [p, new Set<string>()]));
  const reverse = new Map([...graph.keys()].map(p => [p, new Set<string>()]));
  for (const {from, to} of edges) {
    if (!graph.has(from) || !graph.has(to)) continue;
    graph.get(from)!.add(to);
    reverse.get(to)!.add(from);
  }
  const seen = new Set<string>(), order: string[] = [];
  for (const root of graph.keys()) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack: [string, IterableIterator<string>][] = [[root, graph.get(root)!.values()]];
    while (stack.length) {
      const [node, iterator] = stack[stack.length - 1];
      const next = iterator.next();
      if (next.done) { order.push(node); stack.pop(); }
      else if (!seen.has(next.value)) {
        seen.add(next.value);
        stack.push([next.value, graph.get(next.value)!.values()]);
      }
    }
  }
  seen.clear();
  const components: string[][] = [];
  for (let i = order.length - 1; i >= 0; i--) {
    const root = order[i];
    if (seen.has(root)) continue;
    const members: string[] = [], stack = [root];
    seen.add(root);
    while (stack.length) {
      const node = stack.pop()!;
      members.push(node);
      for (const parent of reverse.get(node)!) {
        if (!seen.has(parent)) { seen.add(parent); stack.push(parent); }
      }
    }
    if (members.length > 1 || graph.get(root)!.has(root)) components.push(members.sort());
  }
  return components.sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
}
