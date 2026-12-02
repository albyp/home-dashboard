import { useRef, useState } from 'react';
import { navigate } from '../nav.js';

// ok | warn | bad | off | unknown. The shape differs too (circle, diamond, square),
// so status never relies on colour alone.
export function Dot({ status = 'ok', label }) {
  const cls = { ok: '', warn: 'warn', bad: 'bad', off: 'off', unknown: 'unknown' }[status] ?? 'unknown';
  return <span className={`dot ${cls}`} role="img" aria-label={label || status} />;
}

export function Chip({ level = 'ok', children }) {
  return <span className={`st ${level}`}>{children}</span>;
}

// Internal link without a page reload
export function Link({ to, className, children, ...rest }) {
  return (
    <a
      href={to}
      className={className}
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function agoLabel(minutes) {
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${Math.round(minutes)} min ago`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${m} min ago` : `${h} h ago`;
}

// Percentage sparkline (0–100) with a crosshair and tooltip on hover or touch.
// `minutes` is the span the values cover, oldest first.
export function Spark({ values, label, minutes = 360 }) {
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  if (!values || values.length < 2) return <div className="spark empty">Collecting history…</div>;

  const last = values.length - 1;
  const x = i => (i / last) * 100;
  const y = v => 54 - (clamp(v, 0, 100) / 100) * 50;
  const pts = values.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`);
  const peak = Math.round(Math.max(...values));

  const pick = e => {
    const r = ref.current.getBoundingClientRect();
    setHover(clamp(Math.round(((e.clientX - r.left) / r.width) * last), 0, last));
  };

  return (
    <div className="spark">
      <div className="spark-plot" ref={ref} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
      <svg viewBox="0 0 100 56" preserveAspectRatio="none" role="img" aria-label={`${label}: now ${Math.round(values[last])}%, peak ${peak}%`}>
        <line className="gridln" x1="0" y1={y(50)} x2="100" y2={y(50)} />
        <path className="area-fill" d={`M0,56 L${pts.join(' L')} L100,56 Z`} />
        <polyline className="ln" points={pts.join(' ')} />
        {hover != null && <line className="cross" x1={x(hover)} x2={x(hover)} y1="0" y2="56" />}
      </svg>
      {hover != null && (
        <>
          <span className="spark-dot" style={{ left: `${x(hover)}%`, top: `${(y(values[hover]) / 56) * 100}%` }} />
          <span className="spark-tip" style={{ left: `${clamp(x(hover), 14, 86)}%` }}>
            <b>{Math.round(values[hover])}%</b> · {agoLabel(((last - hover) / last) * minutes)}
          </span>
        </>
      )}
      </div>
      <div className="spark-axis"><span>{agoLabel(minutes)}</span><span>peak {peak}%</span><span>now</span></div>
    </div>
  );
}

const hhmm = minutes => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;

// Power through today (W), midnight to midnight: `values` are the slots so far
// (null = no reading), `slots` the whole day. Crosshair and tooltip on hover/touch.
export function PowerChart({ values, slots = 288, label }) {
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  const have = (values || []).map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (have.length < 2) return <div className="spark empty">Collecting today’s readings…</div>;

  const peak = Math.max(...have.map(([, v]) => v));
  const top = Math.max(10, Math.ceil((peak * 1.15) / 5) * 5);
  const per = (24 * 60) / slots;                         // minutes per slot
  const x = i => ((i + 0.5) / slots) * 100;
  const y = v => 54 - (clamp(v, 0, top) / top) * 50;
  // Unbroken runs of readings; a gap (no data) breaks the line
  const runs = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1][0] === i - 1) run.push([i, v]);
    else runs.push([[i, v]]);
  });
  const pts = run => run.map(([i, v]) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`);

  const pick = e => {
    const r = ref.current.getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left) / r.width) * slots);
    // Snap to the nearest slot that has a reading
    let best = null;
    for (const [j] of have) if (best == null || Math.abs(j - i) < Math.abs(best - i)) best = j;
    setHover(best);
  };
  const now = have[have.length - 1];

  return (
    <div className="spark power-chart">
      <div className="spark-plot" ref={ref} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        <svg viewBox="0 0 100 56" preserveAspectRatio="none" role="img" aria-label={`${label}: now ${Math.round(now[1])} W, peak ${Math.round(peak)} W`}>
          {[0.25, 0.5, 0.75].map(f => <line key={f} className="gridln v" x1={f * 100} x2={f * 100} y1="0" y2="56" />)}
          <line className="gridln" x1="0" y1={y(top / 2)} x2="100" y2={y(top / 2)} />
          {runs.map((run, k) => (
            <g key={k}>
              <path className="area-fill" d={`M${x(run[0][0]).toFixed(2)},54 L${pts(run).join(' L')} L${x(run[run.length - 1][0]).toFixed(2)},54 Z`} />
              <polyline className="ln" points={pts(run).join(' ')} />
            </g>
          ))}
          {hover != null && <line className="cross" x1={x(hover)} x2={x(hover)} y1="0" y2="56" />}
        </svg>
        {hover != null && (
          <>
            <span className="spark-dot" style={{ left: `${x(hover)}%`, top: `${(y(values[hover]) / 56) * 100}%` }} />
            <span className="spark-tip" style={{ left: `${clamp(x(hover), 26, 74)}%` }}>
              <b>{Math.round(values[hover])} W</b> · {hhmm(hover * per)}–{hhmm((hover + 1) * per)}
            </span>
          </>
        )}
      </div>
      <div className="spark-axis"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
      <p className="power-scale">peak {Math.round(peak)} W today · dashed line {top / 2} W</p>
    </div>
  );
}

// kWh per day as small bars, oldest first: [{ date: 'YYYY-MM-DD', kwh }]
export function DayBars({ days, label }) {
  const list = (days || []).filter(d => d.kwh != null);
  if (!list.length) return null;
  const top = Math.max(...list.map(d => d.kwh)) || 1;
  const day = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
  return (
    <div className="daybars" role="img" aria-label={`${label}: ${list.map(d => `${day(d.date)} ${d.kwh} kWh`).join(', ')}`}>
      {days.map(d => (
        <div key={d.date} className="daybar" title={d.kwh != null ? `${day(d.date)} ${d.date}: ${d.kwh} kWh` : `${day(d.date)}: no data`}>
          <span className={d.kwh == null ? 'none' : ''} style={{ height: d.kwh == null ? 0 : `${Math.max(4, (d.kwh / top) * 100)}%` }} />
          <small>{day(d.date).slice(0, 2)}</small>
        </div>
      ))}
    </div>
  );
}

// Ring gauge for a single share (0..max)
export function Ring({ value, max = 100, level = '', label, children }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  const f = max ? clamp(value / max, 0, 1) : 0;
  return (
    <div className="ring">
      <svg viewBox="0 0 44 44" role="img" aria-label={label}>
        <circle className="ring-bg" cx="22" cy="22" r={r} />
        <circle className={`ring-fg ${level}`} cx="22" cy="22" r={r} strokeDasharray={`${(f * c).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 22 22)" />
      </svg>
      <div>{children}</div>
    </div>
  );
}

// 48 half-hour slots from Gatus: 0 no data, 1 ok, 2 slow, 3 failed
const TICK = [['n', 'no data'], ['', 'ok'], ['s', 'slow'], ['d', 'failed']];
export function Ticks({ ticks }) {
  const list = ticks || [];
  const failed = list.filter(t => t === 3).length;
  return (
    <div className="ticks" role="img" aria-label={failed ? `Failed in ${failed} of 48 half-hour slots` : 'All checks passed'}>
      {list.map((t, i) => {
        const hoursAgo = (list.length - 1 - i) / 2;
        return <i key={i} className={TICK[t]?.[0] ?? 'n'} title={`${hoursAgo ? `${hoursAgo} h ago` : 'last half hour'}: ${TICK[t]?.[1] ?? 'no data'}`} />;
      })}
    </div>
  );
}

export function Area({ title, summary, children }) {
  return (
    <section className="area">
      <div className="area-head"><h2>{title}</h2>{summary && <span className="sum">{summary}</span>}</div>
      {children}
    </section>
  );
}

export function Unavailable({ what, error }) {
  return <p className="note">{what} not available{error ? `: ${error}` : ''}.</p>;
}
