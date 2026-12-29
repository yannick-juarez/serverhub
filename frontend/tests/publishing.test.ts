import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "vite";
import type { Publication } from "../src/api/publications";
import { removedByNode, usesText } from "../src/core/publishing/model";

// Through Vite: the API client reads import.meta.env.
const vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
after(() => vite.close());
const { byPublisher, communityItem, mainKind, officialItems } = await vite.ssrLoadModule("/src/apps/graph/gallery.ts") as typeof import("../src/apps/graph/gallery");

test("official templates and those of users share one gallery, told apart by their publisher", () => {
  assert.ok(officialItems.length > 20);
  assert.ok(officialItems.every((item) => item.id !== "empty" && item.publication === null && item.kinds.length > 0));
  const community = communityItem({ id: "a1", kind: "graph", title: "CRM", description: "d", category: "contacts", outline: { nodes: ["source.csv", "output.contacts"] } } as unknown as Publication);
  assert.deepEqual([community.id, community.name, mainKind(community)], ["published:a1", "CRM", "output.contacts"]);
  assert.equal(mainKind({ ...community, kinds: ["tasks.on-create"], category: "tasks" }), "output.tasks");
  assert.deepEqual((["all", "official", "community"] as const).map((filter) => [byPublisher(officialItems[0], filter), byPublisher(community, filter)]), [[true, true], [true, false], [false, true]]);
});

test("what is left out of a publication is listed once per node", () => {
  assert.deepEqual(removedByNode([{ node: "CRM", setting: "Connection" }, { node: "Out", setting: "Board" }, { node: "CRM", setting: "Database" }, { node: "CRM", setting: "Connection" }]),
    [{ node: "CRM", settings: "Connection, Database" }, { node: "Out", settings: "Board" }]);
  assert.deepEqual([0, 1, 2].map(usesText), ["New", "Used 1 time", "Used 2 times"]);
});
