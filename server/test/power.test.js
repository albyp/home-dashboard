import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugEntities, slotAverages, dailyTotals } from '../sources/power.js';

const T0 = Date.parse('2026-12-02T00:00:00+08:00');
const at = (min, state) => ({ state: String(state), last_changed: new Date(T0 + min * 60000).toISOString() });
const MIN = 60000;

test('a plug name expands to the Tapo entity ids; explicit ids are kept', () => {
  assert.deepEqual(plugEntities('tiny'), { switch: 'switch.tiny', watts: 'sensor.tiny_current_consumption', today: 'sensor.tiny_today_s_consumption' });
  assert.deepEqual(plugEntities({ watts: 'sensor.pc_power' }), { watts: 'sensor.pc_power' });
  assert.equal(plugEntities(null), null);
  assert.equal(plugEntities({}), null);
});

test('slot averages are time-weighted: each reading holds until the next', () => {
  // 0–2 min at 10 W, 2–5 min at 20 W: (2×10 + 3×20) / 5 = 16 W
  const v = slotAverages([at(0, 10), at(2, 20)], { start: T0, now: T0 + 5 * MIN, slot: 5 * MIN });
  assert.deepEqual(v, [16]);
});

test('slots run from start to now; before the first reading and unavailable time are gaps', () => {
  const pts = [at(7, 30), at(12, 'unavailable'), at(16, 40)];
  const v = slotAverages(pts, { start: T0, now: T0 + 20 * MIN, slot: 5 * MIN });
  assert.equal(v.length, 4);
  assert.equal(v[0], null);           // 0–5: nothing yet
  assert.equal(v[1], 30);             // 5–10: 30 W from 7 min
  assert.equal(v[2], 30);             // 10–15: 30 W until 12, then unavailable (not counted)
  assert.equal(v[3], 40);             // 15–20: unavailable until 16, then 40 W
});

test("a reading from before the day (HA's state at the start) carries into the first slot", () => {
  const v = slotAverages([at(-90, 12)], { start: T0, now: T0 + 10 * MIN, slot: 5 * MIN });
  assert.deepEqual(v, [12, 12]);
});

test('daily kWh is the last reading of each day, not a stale carry-over after midnight', () => {
  const day = 24 * 60;
  const days = [T0, T0 + day * MIN, T0 + 2 * day * MIN];
  const pts = [
    at(60, 0.05), at(23 * 60, 0.31),                       // day 1 ends on 0.31
    at(day + 0.1, 0.31), at(day + 1, 0), at(day + 600, 0.2), // day 2: yesterday's total for a moment, then reset
    at(2 * day + 30, 'unavailable')                          // day 3: nothing usable
  ];
  assert.deepEqual(dailyTotals(pts, days), [0.31, 0.2, null]);
});
