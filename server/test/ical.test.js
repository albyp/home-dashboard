import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsBetween } from '../sources/ical.js';

process.env.TZ = 'Australia/Perth';

const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:test
BEGIN:VTIMEZONE
TZID:Australia/Perth
BEGIN:STANDARD
TZOFFSETFROM:+0800
TZOFFSETTO:+0800
TZNAME:AWST
DTSTART:19700101T000000
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:swim
SUMMARY:Swimming
LOCATION:Pool
DTSTART;TZID=Australia/Perth:20261104T160000
DTEND;TZID=Australia/Perth:20261104T170000
RRULE:FREQ=WEEKLY;BYDAY=WE
EXDATE;TZID=Australia/Perth:20261216T160000
END:VEVENT
BEGIN:VEVENT
UID:swim
RECURRENCE-ID;TZID=Australia/Perth:20261209T160000
SUMMARY:Swimming (late)
DTSTART;TZID=Australia/Perth:20261209T173000
DTEND;TZID=Australia/Perth:20261209T183000
END:VEVENT
BEGIN:VEVENT
UID:bday
SUMMARY:Birthday
DTSTART;VALUE=DATE:20261210
DTEND;VALUE=DATE:20261211
END:VEVENT
BEGIN:VEVENT
UID:trip
SUMMARY:Trip
DTSTART;VALUE=DATE:20261207
DTEND;VALUE=DATE:20261210
END:VEVENT
BEGIN:VEVENT
UID:utc
SUMMARY:Call
DTSTART:20261210T010000Z
DTEND:20261210T013000Z
END:VEVENT
BEGIN:VEVENT
UID:gone
SUMMARY:Cancelled thing
STATUS:CANCELLED
DTSTART:20261209T010000Z
DTEND:20261209T020000Z
END:VEVENT
BEGIN:VEVENT
UID:old
SUMMARY:Last week
DTSTART:20261202T010000Z
DTEND:20261202T020000Z
END:VEVENT
END:VCALENDAR`;

const day = (s) => new Date(`${s}T00:00:00+08:00`);

test('today and tomorrow: overrides, all-day spans, UTC times, cancelled left out', () => {
  const ev = eventsBetween(ics, day('2026-12-09'), day('2026-12-11'), 'Family');
  assert.deepEqual(ev.map(e => e.title), ['Trip', 'Swimming (late)', 'Birthday', 'Call']);
  const swim = ev.find(e => e.title === 'Swimming (late)');
  assert.equal(swim.start, '2026-12-09T09:30:00.000Z');
  assert.equal(swim.calendar, 'Family');
  assert.equal(ev.find(e => e.title === 'Trip').allDay, true);
  assert.equal(ev.find(e => e.title === 'Birthday').start, '2026-12-10');
  assert.equal(ev.find(e => e.title === 'Call').start, '2026-12-10T01:00:00.000Z');
});

test('weekly repeats land on the right day and EXDATE removes one', () => {
  const titles = from => eventsBetween(ics, day(from), new Date(day(from).getTime() + 86400000)).map(e => e.title);
  assert.deepEqual(titles('2026-12-23'), ['Swimming']);
  assert.deepEqual(titles('2026-12-16'), []);
  assert.deepEqual(titles('2026-12-22'), []);
});
