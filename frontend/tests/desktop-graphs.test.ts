import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphNode } from "../src/api/graphs";
import { graphOpenings, parseGraphTarget, resolveGraphOpening } from "../src/apps/desktop/graphs";

const node = (id: string, kind: string, label?: string, config = {}): GraphNode => ({ id, kind, x: 0, y: 0, label, config });
const openings = (...nodes: GraphNode[]) => graphOpenings({ id: "aB3dE", document: { nodes, edges: [] } }, new Map());

test("a graph opens in the app of each of its outputs", () => {
  const list = openings(node("sql", "query.sql"), node("a", "output.locations", "Stores"), node("b", "output.contacts", undefined, { mode: "live" }), node("t", "output.table"));
  assert.deepEqual(list.map((item) => [item.target, item.app, item.to]), [
    ["aB3dE:globe:a", "Globe", "/globe?locations=aB3dE%3Aa"],
    ["aB3dE:contacts:b", "Contacts", "/contacts?graph=aB3dE%3Ab"],
  ]);
  assert.equal(list[0].name, "Stores");
});

test("several Globe outputs also open together", () => {
  const list = openings(node("a", "output.locations"), node("b", "output.locations"), node("c", "output.layers"));
  assert.equal(list[0].target, "aB3dE:globe:*");
  const query = new URLSearchParams(list[0].to.split("?")[1]);
  assert.deepEqual([...query], [["locations", "aB3dE:a,aB3dE:b"], ["layers", "aB3dE:c"]]);
});

test("a shortcut follows its graph", () => {
  const one = openings(node("a", "output.orbits"));
  assert.equal(resolveGraphOpening("aB3dE:globe:*", one)?.target, "aB3dE:globe:a");
  assert.equal(resolveGraphOpening("aB3dE:globe:gone", one), null);
  assert.deepEqual(parseGraphTarget("aB3dE"), { graphId: "aB3dE", appId: null, nodeId: null });
});
