import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseJlist } from '../src/modules/monitoring/pm2.service';

test('keeps display fields of pm2 jlist and drops the environment', () => {
  const stdout = 'banner line\n' + JSON.stringify([
    { pm_id: 3, name: 'api', pid: 10, monit: { cpu: 12.5, memory: 2048 },
      pm2_env: { status: 'online', pm_uptime: 1000, restart_time: 4, unstable_restarts: 1, exec_mode: 'cluster_mode', instances: 2,
        pm_cwd: '/srv/api', version: '2.1.0', SECRET_TOKEN: 'hunter2', env: { DB_PASSWORD: 'x' } } },
    { pm_id: 1, name: 'worker', pid: 0, monit: { cpu: 0, memory: 0 }, pm2_env: { status: 'stopped', pm_uptime: 500, exec_mode: 'fork_mode', version: 'N/A' } },
  ]);
  const apps = parseJlist(stdout);
  assert.deepEqual(apps.map((a) => a.id), [1, 3]);
  assert.deepEqual(apps[1], { id: 3, name: 'api', status: 'online', pid: 10, cpu: 12.5, memory: 2048, startedAt: 1000, restarts: 4,
    unstableRestarts: 1, mode: 'cluster', instances: 2, cwd: '/srv/api', version: '2.1.0' });
  assert.equal(apps[0].startedAt, null);
  assert.equal(apps[0].version, null);
  assert.ok(!JSON.stringify(apps).includes('hunter2'));
});
