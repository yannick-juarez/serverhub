import assert from "node:assert/strict";
import test from "node:test";
import type { FileSharing } from "../src/api/shares";
import { describeReach } from "../src/core/sharing/model";

const sharing = (part: object) => ({ general: "restricted", people: [{ role: "owner", via: "owner" }], groups: [], invitations: [], environments: [], from: null, ...part }) as unknown as FileSharing;

test("the status bar tells how far a file is shared in one word, the details stay in the tooltip", () => {
  const read = (part: object) => { const { text, detail } = describeReach(sharing(part)); return [text, detail]; };
  assert.deepEqual(read({}), ["Private", "Private"]);
  assert.deepEqual(read({ groups: [{}] }), ["Shared", "Shared with 1 group"]);
  assert.deepEqual(read({ people: [{ role: "viewer", via: "user" }], invitations: [{}], groups: [{}] }), ["Shared", "Shared with 2 people and 1 group"]);
  assert.deepEqual(read({ environments: [{}] }), ["Shared", "Shared with 1 environment"]);
  assert.deepEqual(read({ groups: [{}], invitations: [{}], environments: [{}, {}] }), ["Shared", "Shared with 1 person, 1 group and 2 environments"]);
  assert.deepEqual(read({ from: { name: "Demo" } }), ["Shared", "Shared from Demo"]);
  assert.deepEqual(read({ general: "viewer" }), ["Everyone", "Everyone can view"]);
  assert.deepEqual(read({ general: "editor" }), ["Everyone", "Everyone can edit"]);
});
