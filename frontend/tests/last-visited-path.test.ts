import assert from "node:assert/strict";
import { test } from "node:test";
import { getLastVisitedPath, saveLastVisitedPath } from "../src/core/lastVisitedPath.ts";

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

test("restores each user's most recent page with query and fragment", () => {
  const storage = createStorage();
  saveLastVisitedPath("alice", "/planning?view=week#today", storage);
  saveLastVisitedPath("bob", "/messages", storage);
  assert.equal(getLastVisitedPath("alice", storage), "/planning?view=week#today");
  assert.equal(getLastVisitedPath("bob", storage), "/messages");
  assert.equal(getLastVisitedPath("carol", storage), null);
});

test("does not overwrite a visited page with transient or unsafe paths", () => {
  const storage = createStorage();
  saveLastVisitedPath("alice", "/messages", storage);
  for (const path of ["/", "/login?next=/messages", "/login/", "/foo/../login", "/updating", "//example.com", "/\\example.com", "/\n/example.com"]) {
    saveLastVisitedPath("alice", path, storage);
    assert.equal(getLastVisitedPath("alice", storage), "/messages");
  }
  storage.setItem("last-visited-path:alice", "//example.com");
  assert.equal(getLastVisitedPath("alice", storage), null);
});

test("storage failures do not prevent login or navigation", () => {
  const storage = createStorage();
  storage.getItem = () => { throw new Error("storage unavailable"); };
  storage.setItem = () => { throw new Error("storage unavailable"); };
  const originalError = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    saveLastVisitedPath("alice", "/messages", storage);
    assert.equal(getLastVisitedPath("alice", storage), null);
    assert.equal(errors.length, 2);
  } finally {
    console.error = originalError;
  }
});
