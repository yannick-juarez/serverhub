import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { setActiveEnvironmentId } from "../src/core/environments/active";
import { environmentNeutralPath, environmentStorage } from "../src/core/environments/storage";
import { getLastVisitedPath, saveLastVisitedPath } from "../src/core/lastVisitedPath";
import { pushRecentFile, readRecentFiles } from "../src/ui/filePickerRecent";

const values = new Map<string, string>();
const fake = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
  removeItem: (key: string) => { values.delete(key); },
};
Object.assign(globalThis, { localStorage: fake, window: { localStorage: fake } });
beforeEach(() => values.clear());

test("each environment keeps its own state", () => {
  setActiveEnvironmentId("a");
  environmentStorage.setItem("files_last_path", "/srv/a");
  pushRecentFile("recent", "file-a");
  saveLastVisitedPath("alice", "/graph/a1");
  setActiveEnvironmentId("b");
  assert.equal(environmentStorage.getItem("files_last_path"), null);
  assert.deepEqual(readRecentFiles("recent"), []);
  assert.equal(getLastVisitedPath("alice"), null);
  environmentStorage.setItem("files_last_path", "/srv/b");
  environmentStorage.removeItem("recent");
  setActiveEnvironmentId("a");
  assert.equal(environmentStorage.getItem("files_last_path"), "/srv/a");
  assert.deepEqual(readRecentFiles("recent"), ["file-a"]);
  assert.equal(getLastVisitedPath("alice"), "/graph/a1");
});

test("a state saved before the split goes to the first environment only", () => {
  localStorage.setItem("files_last_path", "/srv/old");
  setActiveEnvironmentId("a");
  assert.equal(environmentStorage.getItem("files_last_path"), "/srv/old");
  setActiveEnvironmentId("b");
  assert.equal(environmentStorage.getItem("files_last_path"), null);
});

test("changing environment keeps the app but drops ids of the URL", () => {
  assert.equal(environmentNeutralPath("/table/db1"), "/table");
  assert.equal(environmentNeutralPath("/files"), "/files");
  assert.equal(environmentNeutralPath("/settings/users/x"), "/settings/users");
  assert.equal(environmentNeutralPath("/"), "/");
});
