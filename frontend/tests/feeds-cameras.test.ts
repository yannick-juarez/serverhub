import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraItems, isLocalCameraId, WEBCAM_ID } from '../src/apps/feeds/cameras';

test('no camera is offered when no video device is visible', () => {
  assert.deepEqual(cameraItems([]), []);
});

test('a camera without an exposed identifier remains usable as the default', () => {
  assert.deepEqual(cameraItems([{ deviceId: '', label: '' }]), [
    { id: WEBCAM_ID, deviceId: undefined, name: 'Default camera' },
  ]);
});

test('named cameras are listed alongside the default camera', () => {
  const items = cameraItems([{ deviceId: 'usb', label: 'USB camera' }]);
  assert.deepEqual(items.map((item) => item.name), ['Default camera', 'USB camera']);
  assert.equal(items[1].deviceId, 'usb');
  assert.equal(items.every((item) => isLocalCameraId(item.id)), true);
  assert.equal(isLocalCameraId('remote-feed'), false);
});
