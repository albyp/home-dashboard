import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeBackend, llmIssues, llmExtras } from '../sources/llm.js';

const rocky = on => ({ name: 'rocky', label: 'Rocky GPU', online: on, version: on ? '0.40.18' : undefined, error: on ? null : 'rocky:11434 timed out',
  loaded: on ? [{ name: 'gemma4-12b-16k:latest', size: 1e10, sizeVram: 1e10, expiresAt: new Date(Date.now() + 5 * 60000).toISOString() }] : [],
  installed: on ? [{ name: 'gemma4-12b-16k:latest', size: 8e9, params: '11.9B' }] : [] });
const tiny = on => ({ name: 'tiny', label: 'Tiny CPU fallback', online: on, version: on ? '0.40.17' : undefined, error: on ? null : 'connect ECONNREFUSED',
  loaded: [], installed: on ? [{ name: 'qwen3.5-4b-8k:latest', size: 3e9, params: '4.7B' }] : [] });
const stack = (r, t, over = {}) => {
  const backends = [rocky(r), tiny(t)];
  const a = activeBackend(backends);
  const l = { backends, active: a && { name: a.name, label: a.label }, webui: { up: true, status: 200, latency: 5, link: 'http://tiny:8080' }, mcp: { up: true, status: 401 }, ...over };
  return { ...l, issues: llmIssues(l) };
};

test('rocky on: chat on the GPU, nothing wrong', () => {
  const l = stack(true, true);
  assert.equal(l.active.label, 'Rocky GPU');
  assert.deepEqual(l.issues, []);
});

test('rocky off is normal: chat falls back to tiny, no issue raised, page says so', () => {
  const l = stack(false, true);
  assert.equal(l.active.label, 'Tiny CPU fallback');
  assert.deepEqual(l.issues, []);
  const cards = llmExtras(l);
  const chat = cards.find(c => c.title === 'Chat');
  assert.equal(chat.rows[0].value, 'Tiny CPU fallback');
  assert.equal(chat.rows[0].level, 'warn');
  const gpu = cards.find(c => c.title.startsWith('Rocky GPU'));
  assert.deepEqual(gpu.rows, [{ label: 'Offline', value: 'off or asleep (normal)', level: 'off' }]);
});

test('tiny down, Open WebUI down and MCP down are raised', () => {
  const l = stack(true, false, { webui: { up: false, status: null, error: '100.82.155.4:8080 timed out' }, mcp: { up: false, status: null, error: 'refused' } });
  assert.deepEqual(l.issues.map(i => [i.level, i.title]), [
    ['bad', 'Open WebUI is down'], ['warn', 'Tiny CPU fallback is down'], ['warn', 'Filesystem MCP is down']
  ]);
  assert.match(stack(false, false).issues[0].detail, /no backend for chat/);
});

test('loaded models show VRAM, CPU-loaded ones show RAM', () => {
  const l = stack(true, true);
  l.backends[1].loaded = [{ name: 'qwen3.5-4b-8k:latest', size: 4 * 1024 ** 3, sizeVram: 0, expiresAt: null }];
  const cards = llmExtras(l);
  assert.match(cards.find(c => c.title.startsWith('Rocky GPU')).rows[0].value, /VRAM · unloads in \d+ min/);
  assert.match(cards.find(c => c.title.startsWith('Tiny')).rows[0].value, /^4\.0 GB RAM \(CPU\)/);
});
