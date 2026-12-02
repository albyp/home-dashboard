import { get } from '../lib/http.js';
import { cached } from '../lib/cache.js';
import { haStates } from './homeassistant.js';

// Smart plugs in Home Assistant that power a host (hosts[].plug). Read-only:
// the dashboard never switches a plug (switching tiny's off would cut tiny).
//
//   plug: tiny        Tapo naming: switch.tiny, sensor.tiny_current_consumption,
//                     sensor.tiny_today_s_consumption
//   plug: { switch, watts, today }   explicit entity ids for other plugs

const SLOT_MS = 5 * 60 * 1000;           // chart resolution: 5-minute averages
const DAY_SLOTS = (24 * 60 * 60 * 1000) / SLOT_MS;
const STALE_MS = 10 * 60 * 1000;          // no reading for 10 min: the plug isn't reporting

export function plugEntities(plug) {
  if (!plug) return null;
  if (typeof plug === 'string') {
    return { switch: `switch.${plug}`, watts: `sensor.${plug}_current_consumption`, today: `sensor.${plug}_today_s_consumption` };
  }
  return plug.switch || plug.watts ? plug : null;
}

const num = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

// Pure: time-weighted averages of a step series (each reading holds until the
// next one) in fixed slots from `start` up to `now`. Unavailable readings and
// time before the first reading are gaps, so a slot with no data is null.
export function slotAverages(points, { start, now, slot = SLOT_MS }) {
  const steps = points
    .map(p => ({ t: Date.parse(p.last_changed ?? p.last_updated), v: num(p.state) }))
    .filter(p => !Number.isNaN(p.t))
    .sort((a, b) => a.t - b.t);
  const count = Math.max(0, Math.ceil((now - start) / slot));
  const sum = new Array(count).fill(0);
  const covered = new Array(count).fill(0);
  steps.forEach((s, i) => {
    if (s.v == null) return;
    const from = Math.max(s.t, start);
    const to = Math.min(i + 1 < steps.length ? steps[i + 1].t : now, now);
    for (let t = from; t < to;) {
      const k = Math.floor((t - start) / slot);
      const end = Math.min(to, start + (k + 1) * slot);
      sum[k] += s.v * (end - t);
      covered[k] += end - t;
      t = end;
    }
  });
  return sum.map((s, k) => (covered[k] ? Math.round((s / covered[k]) * 10) / 10 : null));
}

// Pure: kWh per day from a "today's consumption" sensor (it resets at
// midnight), as the last reading of each day. Not the highest: a plug can
// repeat yesterday's total for a few seconds after midnight before resetting.
// `days` are midnight times.
export function dailyTotals(points, days) {
  return days.map((d, i) => {
    const end = days[i + 1] ?? Infinity;
    const vals = points
      .filter(p => { const t = Date.parse(p.last_changed); return t >= d && t < end; })
      .map(p => num(p.state))
      .filter(v => v != null);
    return vals.length ? Math.round(vals[vals.length - 1] * 1000) / 1000 : null;
  });
}

function midnight(t, daysBack = 0) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysBack);
  return d.getTime();
}

async function history(src, ids, start, end) {
  const q = new URLSearchParams({ filter_entity_id: ids.join(','), end_time: new Date(end).toISOString() });
  // HA answers with one list per entity; the first item of each is its state at `start`
  const lists = await get(
    `${src.url.replace(/\/$/, '')}/api/history/period/${new Date(start).toISOString()}?${q}&minimal_response&no_attributes`,
    { headers: { Authorization: `Bearer ${src.token}` }, timeout: 10000 }
  );
  return Object.fromEntries(ids.map(id => [id, lists.find(l => l[0]?.entity_id === id) || []]));
}

// One host's plug: state now, today's 5-minute power curve, kWh today and the last days
export async function plugPower(config, host) {
  const ids = plugEntities(host.plug);
  const src = config.sources.homeassistant;
  if (!ids || !src?.token) return null;
  return cached(`power:${host.name}`, async () => {
    const states = await haStates(config);
    if (states?.error) throw new Error(states.error);
    const sw = states.byId[ids.switch];
    const w = states.byId[ids.watts];
    const kwh = states.byId[ids.today];
    if (!sw && !w) throw new Error(`${ids.switch || ids.watts} is not in Home Assistant`);

    const now = Date.now();
    const today = midnight(now);
    const days = Array.from({ length: 8 }, (_, i) => midnight(now, 7 - i));   // 7 days ago … today
    // Power is reported every few seconds, so only today's; the kWh counter for the week
    const [wh, kh] = await Promise.all([
      ids.watts ? history(src, [ids.watts], today, now) : {},
      ids.today ? history(src, [ids.today], days[0], now) : {}
    ]);
    const watts = wh[ids.watts] || [];
    const totals = ids.today ? dailyTotals(kh[ids.today] || [], days) : [];

    const updated = w?.last_updated || sw?.last_updated || null;
    const unavailable = [sw?.state, w?.state].some(s => s === 'unavailable');
    return {
      entity: ids.switch || ids.watts,
      state: unavailable ? 'unavailable' : sw ? sw.state : 'on',
      watts: num(w?.state),
      stale: !updated || now - Date.parse(updated) > STALE_MS,
      updated,
      todayKwh: num(kwh?.state),
      // 288 five-minute slots from midnight, filled up to now (later slots are absent)
      today: slotAverages(watts, { start: today, now }),
      slots: DAY_SLOTS,
      // First reading HA holds: before it there is no data (a new plug, or history purged)
      since: watts.find(p => num(p.state) != null)?.last_changed ?? null,
      // The 7 days before today, oldest first; null where the plug has no data
      days: days.slice(0, 7).map((d, i) => ({ date: new Date(d).toLocaleDateString('en-CA'), kwh: totals[i] ?? null }))
    };
  }, 60 * 1000);
}
