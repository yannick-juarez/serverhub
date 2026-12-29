import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { DEFAULT_DETECTION_CLASSES, DETECTION_CLASSES, filterDetectionClassGroups } from '../src/apps/feeds/detection';

const require = createRequire(import.meta.url);
const modelClasses = require('@tensorflow-models/coco-ssd/dist/classes.js').CLASSES as Record<string, { displayName: string }>;

test('the class picker offers each label supported by COCO-SSD exactly once', () => {
  const expected = Object.values(modelClasses).map((item) => item.displayName).sort();
  assert.deepEqual([...DETECTION_CLASSES].sort(), expected);
  assert.equal(new Set(DETECTION_CLASSES).size, DETECTION_CLASSES.length);
});

test('the existing default classes remain selectable', () => {
  assert.deepEqual([...DEFAULT_DETECTION_CLASSES], ['person', 'cat', 'dog', 'car']);
  assert.ok(DEFAULT_DETECTION_CLASSES.every((item) => DETECTION_CLASSES.includes(item)));
});

test('object search matches class names and category names without changing the catalog', () => {
  const catalog = [...DETECTION_CLASSES];
  assert.deepEqual(filterDetectionClassGroups('  TRAFFIC  ').flatMap((group) => group.classes), ['traffic light']);
  const animals = filterDetectionClassGroups('animals');
  assert.equal(animals.length, 1);
  assert.ok(animals[0].classes.includes('cat'));
  assert.deepEqual(filterDetectionClassGroups('not a class'), []);
  assert.deepEqual(DETECTION_CLASSES, catalog);
});
