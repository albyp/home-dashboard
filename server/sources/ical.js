import ICAL from 'ical.js';
import { get } from '../lib/http.js';
import { cached } from '../lib/cache.js';

// Calendars from a private iCal link (Google Calendar: Settings → the calendar →
// "Secret address in iCal format"). Read only, no account or OAuth. The link is
// a secret: keep it in .env. Repeating events are expanded here.

const MAX_STEPS = 20000; // a daily event from years ago is a few thousand steps

const dateOnly = t => `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;

// Events overlapping [from, to) in one .ics text
export function eventsBetween(text, from, to, calendarName = null) {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(tz);

  const events = root.getAllSubcomponents('vevent').map(v => new ICAL.Event(v));
  const masters = new Map();
  for (const e of events) if (!e.isRecurrenceException()) masters.set(e.uid, e);
  for (const e of events) if (e.isRecurrenceException()) masters.get(e.uid)?.relateException(e);

  const out = [];
  const push = (item, start, end) => {
    if (item.component.getFirstPropertyValue('status') === 'CANCELLED') return;
    const s = start.toJSDate();
    const en = end ? end.toJSDate() : s;
    // All-day events end at midnight after their last day (exclusive)
    if (!(s < to && (en > from || (en.getTime() === s.getTime() && s >= from)))) return;
    out.push({
      id: `${item.uid}@${start.toString()}`,
      title: item.summary || '(no title)',
      location: item.location || null,
      calendar: calendarName,
      allDay: start.isDate,
      start: start.isDate ? dateOnly(start) : s.toISOString(),
      end: start.isDate ? (end ? dateOnly(end) : dateOnly(start)) : en.toISOString()
    });
  };

  for (const e of masters.values()) {
    if (!e.isRecurring()) {
      push(e, e.startDate, e.endDate);
      continue;
    }
    const it = e.iterator();
    for (let i = 0, next; i < MAX_STEPS && (next = it.next()); i++) {
      if (next.toJSDate() >= to) break;
      const o = e.getOccurrenceDetails(next);
      push(o.item, o.startDate, o.endDate);
    }
  }
  return out.sort((a, b) => new Date(a.allDay ? `${a.start}T00:00:00` : a.start) - new Date(b.allDay ? `${b.start}T00:00:00` : b.start));
}

// Today and tomorrow, from every kiosk.calendars entry that has an `ical` link
export function icalCalendar(config) {
  const cals = (config.kiosk.calendars || []).filter(c => c.ical);
  if (!cals.length) return null;
  return cached('ical:calendar', async () => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    const to = new Date(from);
    to.setDate(to.getDate() + 2);
    const results = await Promise.allSettled(cals.map(async (c, i) => {
      let text;
      try {
        text = await get(c.ical, { as: 'text', timeout: 10000 });
      } catch (err) {
        // The error names the URL path, which holds the secret: keep it out of logs
        throw new Error(`calendar ${c.name || i + 1}: ${err.status ? `returned ${err.status}` : 'not reachable'}`);
      }
      return eventsBetween(text, from, to, c.name || null);
    }));
    const ok = results.filter(r => r.status === 'fulfilled');
    // One calendar down shouldn't blank the others; all down is an error
    if (!ok.length) throw results[0].reason;
    return ok.flatMap(r => r.value)
      .sort((a, b) => new Date(a.allDay ? `${a.start}T00:00:00` : a.start) - new Date(b.allDay ? `${b.start}T00:00:00` : b.start));
  }, 5 * 60 * 1000);
}
