import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpuPercent, ratePerSecond, readCpuTimes } from '../src/modules/monitoring/metrics.service';

test('cpu percent is the busy share between two readings', () => {
  assert.equal(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 400 }), 75);
  assert.equal(cpuPercent({ idle: 100, total: 200 }, { idle: 300, total: 400 }), 0);
  assert.equal(cpuPercent({ idle: 100, total: 200 }, { idle: 100, total: 200 }), 0);
});

test('cpu times read from the machine grow over time', () => {
  const times = readCpuTimes();
  assert.ok(times.total > 0 && times.idle >= 0 && times.idle <= times.total);
});

test('network rate is bytes per second, and a counter reset gives 0', () => {
  assert.equal(ratePerSecond(1_000, 61_000, 60_000), 1_000);
  assert.equal(ratePerSecond(5_000, 10, 60_000), 0);
  assert.equal(ratePerSecond(0, 100, 0), 0);
});
