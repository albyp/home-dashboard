import { useEffect, useState } from 'react';
import { usePoll } from '../api.js';
import { byMachine } from '../groups.js';
import { Dot, Link } from './parts.jsx';
import Overview from './Overview.jsx';
import Service from './Service.jsx';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/fraunces/500.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './admin.css';

// Each swatch is a tiny window: sidebar strip, page, a line of text and the CTA dot
const THEMES = [
  { id: 'auto', name: 'Auto (sage by day, moss by night)', side: '#4f6d56', page: 'linear-gradient(135deg, #f4f2ec 0 50%, #191f1a 50% 100%)', ink: '#94a196', cta: '#7b3f8c' },
  { id: 'minimal', name: 'Minimal (light)', side: '#f6f6f6', page: '#ffffff', ink: '#c8c8c8', cta: '#7c5cf0' },
  { id: 'minimal-dark', name: 'Minimal (dark)', side: '#262626', page: '#1e1e1e', ink: '#4a4a4a', cta: '#a68af9' },
  { id: 'sage', name: 'Sage', side: '#4f6d56', page: '#f4f2ec', ink: '#cfcabd', cta: '#7b3f8c' },
  { id: 'powder', name: 'Powder', side: '#8fb3d9', page: '#fbf6ea', ink: '#e0d5bd', cta: '#e2725b' },
  { id: 'moss', name: 'Moss', side: '#0d100d', page: '#191f1a', ink: '#3a463c', cta: '#d4a5e0' },
  { id: 'terminal', name: 'Terminal', side: '#11111b', page: '#1e1e2e', ink: '#45475a', cta: '#cba6f7' }
];
const THEME_KEY = 'hd-theme';

function savedTheme() {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return THEMES.some(x => x.id === t) ? t : 'auto';
  } catch {
    return 'auto';
  }
}

function worst(problems) {
  if (problems?.some(p => p.level === 'bad')) return 'bad';
  if (problems?.some(p => p.level === 'warn')) return 'warn';
  return 'ok';
}

// One block per machine, with its services under category subheadings
function NavMachine({ machine, asleep, path }) {
  return (
    <nav className="navgroup list" aria-label={machine.name}>
      <div className="navlabel">{machine.name}{asleep && <span className="asleep">asleep</span>}</div>
      {machine.categories.map(c => (
        <div className="navcat" key={c.name}>
          <div className="navsub">{c.name}</div>
          {c.items.map(s => (
            <Link key={s.id} to={`/s/${s.id}`} className={`nav${path === `/s/${s.id}` ? ' active' : ''}`}>
              <Dot status={s.status} label={`${s.name}: ${s.status}`} />
              {s.name}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

function ThemePicker({ theme, setTheme }) {
  return (
    <div className="themes" role="group" aria-label="Theme">
      {THEMES.map(t => (
        <button
          key={t.id}
          type="button"
          style={{ '--sw-side': t.side, '--sw-page': t.page, '--sw-ink': t.ink, '--sw-cta': t.cta }}
          aria-pressed={theme === t.id}
          aria-label={t.name}
          title={t.name}
          onClick={() => setTheme(t.id)}
        >
          <span className="sw-side" aria-hidden="true" />
          <span className="sw-line" aria-hidden="true" />
          <span className="sw-dot" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export default function AdminApp({ path }) {
  const overview = usePoll('/api/overview', 15000);
  const data = overview.data;
  const [theme, setTheme] = useState(savedTheme);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.className = 'admin-root';
    root.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* private window */ }
  }, [theme]);

  // Close the phone menu after moving to another page
  useEffect(() => setMenuOpen(false), [path]);

  useEffect(() => {
    const bad = data?.problems?.filter(p => p.level === 'bad').length;
    document.title = `${bad ? `(${bad}) ` : ''}${data?.title || 'home-dashboard'}`;
  }, [data]);

  const serviceId = path.match(/^\/s\/([a-z0-9-]+)/)?.[1];
  const status = worst(data?.problems);

  return (
    <div className="shell">
      <aside className={`side${menuOpen ? ' open' : ''}`}>
        <div className="side-top">
          <Link to="/" className="brand">
            <div className="brand-mark">{(data?.host || 'h')[0]}</div>
            <div><b>{data?.host || 'home'}</b><small>{data?.title || 'home-dashboard'}</small></div>
          </Link>
          <button type="button" className="menu-btn" aria-expanded={menuOpen} aria-controls="side-nav" onClick={() => setMenuOpen(o => !o)}>
            <Dot status={status} label="Overall status" />
            <span className="bars" aria-hidden="true" />
            Menu
          </button>
        </div>
        <div className="side-nav" id="side-nav">
          <nav className="navgroup">
            <Link to="/" className={`nav${!serviceId ? ' active' : ''}`}><Dot status={status} label="Overall status" />Overview</Link>
          </nav>
          {byMachine(data?.sidebar, data?.hosts).map(m => {
            const h = data.hosts.find(x => x.name === m.host);
            return <NavMachine key={m.name} machine={m} asleep={h?.sleeps && h.online === false} path={path} />;
          })}
        </div>
        <div className="side-foot">
          <ThemePicker theme={theme} setTheme={setTheme} />
          <div className="side-links">
            <a href="/kiosk">Kiosk view</a>
            <form method="post" action="/logout"><button type="submit" className="linkbtn">Log out</button></form>
          </div>
        </div>
      </aside>
      <main className="main">
        {serviceId ? <Service id={serviceId} /> : <Overview poll={overview} />}
      </main>
    </div>
  );
}
