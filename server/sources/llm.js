import { get, probe } from '../lib/http.js';
import { cached } from '../lib/cache.js';

// The local LLM stack (~/homelab/llm-stack on tiny): Open WebUI for chat, an
// Ollama on rocky's GPU (often off) and a CPU fallback Ollama on tiny, plus the
// filesystem MCP tool server (mcpo). All read-only GETs with short timeouts.
//
// sources.llm.ollama   list of { name, label, url } (first one is preferred for chat)
// sources.llm.webui    Open WebUI base URL the server can reach (its /health is probed)
// sources.llm.link     Open WebUI link for the browser
// sources.llm.mcp      mcpo base URL. Any HTTP answer (401 without a key) means up;
//                      the dashboard never holds the mcpo key.

const TIMEOUT = 2000;

const safe = p => p.then(v => v, error => ({ error: error.message }));

async function ollama({ name, label, url }) {
  const version = await safe(get(`${url}/api/version`, { timeout: TIMEOUT }));
  if (version.error) return { name, label, url, online: false, error: version.error, loaded: [], installed: [] };
  const [ps, tags] = await Promise.all([
    safe(get(`${url}/api/ps`, { timeout: TIMEOUT })),
    safe(get(`${url}/api/tags`, { timeout: TIMEOUT }))
  ]);
  return {
    name, label, url,
    online: true,
    version: version.version || null,
    loaded: (ps.models || []).map(m => ({ name: m.name, size: m.size ?? null, sizeVram: m.size_vram ?? null, expiresAt: m.expires_at || null })),
    installed: (tags.models || []).map(m => ({ name: m.name, size: m.size ?? null, params: m.details?.parameter_size || null }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    error: ps.error || tags.error || null
  };
}

// Pure: which Ollama chat lands on. The first one that answers wins.
export function activeBackend(backends) {
  return backends.find(b => b.online) || null;
}

// Pure: what's wrong. Rocky (the first, GPU) being off is normal and not raised.
export function llmIssues(l) {
  if (!l || l.error) return [];
  const out = [];
  if (l.webui && !l.webui.up) out.push({ level: 'bad', title: 'Open WebUI is down', detail: l.webui.error || `HTTP ${l.webui.status}` });
  for (const b of l.backends.slice(1)) {
    if (!b.online) out.push({ level: 'warn', title: `${b.label} is down`, detail: l.active ? b.error : `no backend for chat: ${b.error}` });
  }
  if (l.mcp && !l.mcp.up) out.push({ level: 'warn', title: 'Filesystem MCP is down', detail: l.mcp.error || `HTTP ${l.mcp.status}` });
  return out;
}

export function llm(config) {
  const src = config.sources.llm;
  if (!src) return null;
  return cached('llm', async () => {
    const [backends, webui, mcp] = await Promise.all([
      Promise.all((src.ollama || []).map(ollama)),
      src.webui ? probe(`${src.webui}/health`, { timeout: TIMEOUT }) : null,
      src.mcp ? probe(src.mcp, { timeout: TIMEOUT }) : null
    ]);
    const active = activeBackend(backends);
    const l = {
      backends,
      active: active ? { name: active.name, label: active.label } : null,
      webui: webui && { up: webui.ok === true, status: webui.status, latency: webui.latency, error: webui.error || null, link: src.link || src.webui },
      // mcpo answers 401 without its key: any HTTP status below 500 is up
      mcp: mcp && { up: mcp.status != null && mcp.status < 500, status: mcp.status, error: mcp.error || null }
    };
    l.issues = llmIssues(l);
    return l;
  }, 15 * 1000);
}

const GB = 1024 ** 3;
const gb = b => (b == null ? '—' : `${(b / GB).toFixed(1)} GB`);
export const memory = m => (m.sizeVram ? `${gb(m.sizeVram)} VRAM` : `${gb(m.size)} RAM (CPU)`);
function until(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const m = Math.round((t - Date.now()) / 60000);
  if (m > 10 * 365 * 24 * 60) return 'kept loaded';
  return m <= 0 ? 'unloading' : m < 60 ? `unloads in ${m} min` : `unloads in ${Math.round(m / 60)} h`;
}

// The LLM page (service extras). Rows are { label, value, level }.
export function llmExtras(l) {
  if (!l) return [{ title: 'LLM', rows: [], empty: 'Not configured (sources.llm)' }];
  if (l.error) return [{ title: 'LLM', rows: [], empty: l.error }];
  const cards = [];
  if (l.issues.length) cards.push({ title: "What's wrong", rows: l.issues.map(i => ({ label: i.title, value: i.detail, level: i.level })), empty: '' });
  cards.push({
    title: 'Chat',
    rows: [
      { label: 'Backend now', value: l.active ? l.active.label : 'none: no Ollama answers', level: !l.active ? 'bad' : l.active.name === l.backends[0]?.name ? 'ok' : 'warn' },
      ...(l.webui ? [{ label: 'Open WebUI', value: l.webui.up ? `up · ${l.webui.latency} ms` : `down · ${l.webui.error || `HTTP ${l.webui.status}`}`, level: l.webui.up ? 'ok' : 'bad' }] : []),
      ...(l.mcp ? [{ label: 'Filesystem MCP', value: l.mcp.up ? 'up' : `down · ${l.mcp.error || `HTTP ${l.mcp.status}`}`, level: l.mcp.up ? 'ok' : 'warn' }] : [])
    ],
    empty: ''
  });
  l.backends.forEach((b, i) => {
    const offLevel = i === 0 ? 'off' : 'bad';
    cards.push({
      title: `${b.label}${b.version ? ` · Ollama ${b.version}` : ''}`,
      rows: b.online ? [
        ...b.loaded.map(m => ({ label: `${m.name} (loaded)`, value: `${memory(m)} · ${until(m.expiresAt)}`, level: 'ok' })),
        ...b.installed.map(m => ({ label: m.name, value: [m.params, gb(m.size)].filter(Boolean).join(' · ') }))
      ] : [{ label: 'Offline', value: i === 0 ? 'off or asleep (normal)' : b.error, level: offLevel }],
      empty: 'No models installed'
    });
  });
  return cards;
}
