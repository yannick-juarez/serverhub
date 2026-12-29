import assert from 'node:assert/strict';
import test from 'node:test';
import connection from '../dist/app/connection.js';

const { ConnectionMonitor, retryDelay } = connection;

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = { status: 200, network: true, pending: false, requests: 0, seen: [] };
  const monitor = new ConnectionMonitor({
    request: async () => { world.requests += 1; if (world.status === null) throw new Error('down'); return world.status; },
    hasNetwork: () => world.network,
    onCheck: (health) => { world.seen.push(health); return world.pending; },
  });
  t.after(() => monitor.stop());
  const wait = async (ms) => { t.mock.timers.tick(ms); await new Promise(setImmediate); };
  return { world, monitor, wait };
}

test('one lost request is not an outage, two are', async (t) => {
  const { world, monitor, wait } = setup(t);
  world.status = null;
  await monitor.check();
  assert.equal(monitor.health, 'online');
  await wait(retryDelay(0));
  assert.equal(monitor.health, 'unreachable');
  world.status = 200;
  await wait(retryDelay(1));
  assert.equal(monitor.health, 'online');
});

test('no network is reported at once, without any request', async (t) => {
  const { world, monitor } = setup(t);
  world.network = false;
  await monitor.check();
  assert.equal(monitor.health, 'offline');
  assert.equal(world.requests, 0);
});

test('a 5xx answer means an update', async (t) => {
  const { world, monitor } = setup(t);
  world.status = 503;
  await monitor.check();
  await monitor.check();
  assert.equal(monitor.health, 'maintenance');
});

test('checks slow down when all is well, and stay frequent while a page has to load', async (t) => {
  const { world, monitor, wait } = setup(t);
  await monitor.check();
  await wait(29_000);
  assert.equal(world.requests, 1);
  await wait(1_000);
  assert.equal(world.requests, 2);
  world.pending = true;
  await monitor.check();
  await wait(retryDelay(0));
  assert.equal(world.requests, 4);
  assert.equal(retryDelay(50), 15_000);
});

test('a check asked during another one runs after it', async (t) => {
  const { world, monitor } = setup(t);
  await Promise.all([monitor.check(), monitor.check(), monitor.check()]);
  await new Promise(setImmediate);
  assert.equal(world.requests, 2);
});
