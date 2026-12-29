import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CAMERA_VIEW, readCameraView, saveCameraView } from "../src/apps/globe/camera-view";

const storing = (value: string | null) => ({ getItem: () => value });

test("Globe opens over Europe until a view is saved", () => {
  assert.deepEqual(readCameraView(storing(null)), DEFAULT_CAMERA_VIEW);
});

test("an unusable saved view falls back to Europe", () => {
  for (const value of ["{", "3", "{}", JSON.stringify({ ...DEFAULT_CAMERA_VIEW, latitude: 120 }), JSON.stringify({ ...DEFAULT_CAMERA_VIEW, heading: null })]) {
    assert.deepEqual(readCameraView(storing(value)), DEFAULT_CAMERA_VIEW);
  }
});

test("a saved view is read back as it was", () => {
  const view = { longitude: 2.35, latitude: 48.85, height: 1200, heading: 30, pitch: -40, roll: 0 };
  let saved = "";
  saveCameraView({ setItem: (_key, value) => { saved = value; } }, view);
  assert.deepEqual(readCameraView(storing(saved)), view);
});
