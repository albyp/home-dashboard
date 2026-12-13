import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containerUsage } from '../sources/docker.js';

test('container CPU is a share of the whole machine; memory leaves out page cache', () => {
  const s = {
    cpu_stats: { cpu_usage: { total_usage: 1_300 }, system_cpu_usage: 20_000, online_cpus: 12 },
    precpu_stats: { cpu_usage: { total_usage: 1_000 }, system_cpu_usage: 10_000 },
    memory_stats: { usage: 64_000_000, stats: { inactive_file: 18_000_000 } }
  };
  assert.deepEqual(containerUsage('gatus', s), { name: 'gatus', cpu: 3, mem: 46_000_000 });
});

test('first sample (no previous reading) reads as idle, not as an error', () => {
  const s = { cpu_stats: { cpu_usage: { total_usage: 5 }, system_cpu_usage: 10 }, precpu_stats: {}, memory_stats: {} };
  assert.deepEqual(containerUsage('x', s), { name: 'x', cpu: 0, mem: null });
});
