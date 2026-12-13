// Example data for DEMO=1 (local development without the homelab).
// Shapes match the real snapshots in snapshot/*.js. All figures are made up.
import { analyse } from './sources/solar.js';
import { hangarExtras } from './sources/hangar.js';
import { llmExtras, llmIssues } from './sources/llm.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const ago = ms => new Date(Date.now() - ms).toISOString();
const localMinute = ms => new Date(Date.now() - ms + 8 * HOUR).toISOString().slice(0, 16);

// Voice notes (Hangar): made-up counts in the status.json shape
function demoHangar() {
  return {
    updated: ago(12000),
    mode: 'benchmark',
    recordings: { total: 14, audio_minutes: 23.6, latest: localMinute(40 * MIN) },
    workers: [
      { name: 'tiny', queued: 0, running: 1, done: 13, failed: 0, current: 'summarise · 2 min note', last_finished: ago(6 * MIN), last_error: null },
      { name: 'rocky', queued: 3, running: 0, done: 11, failed: 0, current: null, last_finished: ago(14 * HOUR), last_error: null }
    ],
    outputs: { transcripts: { ok: 24, failed: 0 }, summaries: { ok: 22, failed: 0 } },
    rocky: { state: 'busy', reasons: ['steam app 730'], since: ago(50 * MIN) },
    recent: [
      { recorded: localMinute(40 * MIN), duration_s: 128, runs: { tiny: 'running', rocky: 'queued' } },
      { recorded: localMinute(5 * HOUR), duration_s: 41, runs: { tiny: 'done', rocky: 'queued' } },
      { recorded: localMinute(26 * HOUR), duration_s: 315, runs: { tiny: 'done', rocky: 'done' } },
      { recorded: localMinute(30 * HOUR), duration_s: 9, runs: { tiny: 'done', rocky: 'done' } }
    ],
    issues: []
  };
}
const GB = 1024 ** 3;

// Local LLM stack: rocky's GPU on, one model loaded
function demoLlm() {
  const l = {
    backends: [
      { name: 'rocky', label: 'Rocky GPU', url: '#', online: true, version: '0.40.18', error: null,
        loaded: [{ name: 'gemma4-12b-16k:latest', size: 10.1 * GB, sizeVram: 10.1 * GB, expiresAt: new Date(Date.now() + 4 * MIN).toISOString() }],
        installed: [['gemma4-12b-16k:latest', '11.9B', 8.0], ['gpt-oss-20b-16k:latest', '20.9B', 13.8], ['qwen3.5-9b-16k:latest', '9.0B', 6.1], ['qwen3:14b', '14.8B', 8.6]]
          .map(([name, params, g]) => ({ name, params, size: g * GB })) },
      { name: 'tiny', label: 'Tiny CPU fallback', url: '#', online: true, version: '0.40.17', error: null, loaded: [],
        installed: [['nomic-embed-text:latest', '137M', 0.3], ['qwen3.5-4b-8k:latest', '4.7B', 3.4]].map(([name, params, g]) => ({ name, params, size: g * GB })) }
    ],
    active: { name: 'rocky', label: 'Rocky GPU' },
    webui: { up: true, status: 200, latency: 6, error: null, link: '#' },
    mcp: { up: true, status: 401, error: null }
  };
  return { ...l, issues: llmIssues(l) };
}

function ticks(down = [], slow = []) {
  return Array.from({ length: 48 }, (_, i) => (down.includes(i) ? 3 : slow.includes(i) ? 2 : 1));
}

function check(name, { status = 'ok', ms = 30, uptime = 1, down = [], slow = [], http = 200, failingFor = 0 } = {}) {
  return {
    key: `apps_${name.toLowerCase().replace(/\W+/g, '-')}`,
    name,
    group: 'apps',
    status,
    httpStatus: http,
    responseMs: ms,
    errors: status === 'bad' ? [`HTTP ${http}`] : [],
    lastCheck: ago(40000),
    lastSuccess: status === 'ok' ? ago(40000) : ago(failingFor + MIN),
    failingSince: status === 'bad' ? ago(failingFor) : null,
    uptime24h: uptime,
    medianMs: ms,
    ticks: ticks(down, slow)
  };
}

const SERVICES = [
  ['jellyfin', 'Media', 'rocky', 'Jellyfin', check('Jellyfin', { ms: 38 })],
  ['seerr', 'Media', 'rocky', 'Seerr', check('Seerr', { ms: 64, slow: [31] })],
  ['home-assistant', 'Home', 'tiny', 'Home Assistant', check('Home Assistant', { ms: 22 })],
  ['tandoor', 'Home', 'tiny', 'Tandoor', check('Tandoor', { ms: 91 })],
  ['actual-budget', 'Home', 'tiny', 'Actual Budget', check('Actual Budget', { ms: 17 })],
  ['adguard-home', 'Network tools', 'tiny', 'AdGuard Home', check('AdGuard Home', { ms: 11 })],
  ['sonarr', 'ARR stack', 'rocky', 'Sonarr', check('Sonarr', { status: 'bad', http: 502, ms: 12, uptime: 0.989, down: [47], failingFor: 14 * MIN })],
  ['radarr', 'ARR stack', 'rocky', 'Radarr', check('Radarr', { ms: 29 })],
  ['prowlarr', 'ARR stack', 'rocky', 'Prowlarr', check('Prowlarr', { ms: 33 })],
  ['qbittorrent', 'ARR stack', 'rocky', 'qBittorrent', check('qBittorrent', { ms: 44, uptime: 0.996, down: [12] })],
  ['syncthing', 'File management', 'tiny', 'Syncthing', check('Syncthing', { ms: 9 })],
  ['hangar', 'AI', 'tiny', 'Hangar', check('Hangar', { ms: 3 })],
  ['llm', 'AI', 'tiny', 'LLM', check('Open WebUI', { ms: 6 })],
  ['gatus', 'Monitoring', 'tiny', 'Gatus', check('Gatus', { ms: 4 })]
].map(([id, category, host, name, c]) => ({ id, category, host, name, url: '#', status: c.status, check: c }));

// A made-up Open-Meteo-shaped forecast: sunrise 6:00, sunset 7:30pm,
// today mostly sunny, tomorrow cloudier. Fed through the real analyse().
export function demoForecast() {
  const offset = 10 * 3600;
  const localDate = n => new Date(Date.now() + offset * 1000 + n * 86400000).toISOString().slice(0, 10);
  const days = [0, 1, 2].map(localDate);
  const peak = [960, 620, 880];
  const cloudAt = (d, h) => [[18, 22, 30, 16], [40, 70, 55, 60], [10, 15, 20, 10]][d][Math.floor(h / 6)];
  const hourly = { time: [], shortwave_radiation: [], cloud_cover: [], uv_index: [] };
  days.forEach((date, d) => {
    for (let h = 0; h < 24; h++) {
      const mid = h - 0.5; // value at h describes the hour before
      const x = (mid - 6) / (19.5 - 6);
      const sun = x > 0 && x < 1 ? Math.sin(Math.PI * x) ** 1.3 : 0;
      const dip = d === 1 && (h === 13 || h === 14) ? 0.45 : 1;
      hourly.time.push(`${date}T${String(h).padStart(2, '0')}:00`);
      hourly.shortwave_radiation.push(Math.round(peak[d] * sun * dip));
      hourly.cloud_cover.push(cloudAt(d, h));
      hourly.uv_index.push(Math.round(11 * sun * dip * 10) / 10);
    }
  });
  hourly.time.push(`${localDate(3)}T00:00`);
  hourly.shortwave_radiation.push(0);
  hourly.cloud_cover.push(10);
  hourly.uv_index.push(0);
  return {
    utc_offset_seconds: offset,
    hourly,
    daily: {
      time: days,
      sunrise: days.map(d => `${d}T06:00`),
      sunset: days.map(d => `${d}T19:30`),
      uv_index_max: [11, 7, 10]
    }
  };
}
const DEMO_SOLAR = { systemKw: 6.6, feedInPeak: '15:00-21:00' };

const cpuHistory =[28, 27, 24, 26, 20, 23, 12, 18, 22, 25, 21, 24, 26, 25, 22, 19, 17, 20, 23, 21, 18, 16, 14, 12]
  .map(v => 40 - v);

// A host's smart plug (hosts[].plug): today's 5-minute power since midnight and the last week's kWh
function demoPower({ base, busy, asleep = [], week }) {
  const d = new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  const today = Array.from({ length: Math.ceil(mins / 5) }, (_, i) => {
    const h = (i * 5) / 60;
    // Hours asleep (negative = hours before now)
    if (asleep.some(([a, b]) => h >= (a < 0 ? mins / 60 + a : a) && h < (b < 0 ? mins / 60 + b : b))) return 2.1;
    const wave = Math.sin(i / 7) * 2 + Math.sin(i / 2.3) * 1.2;
    const peak = h > 9 && h < 11 ? busy : h > 19 && h < 22 ? busy * 0.7 : 0;
    return Math.round((base + wave + peak) * 10) / 10;
  });
  const days = week.map((kwh, i) => {
    const day = new Date(d);
    day.setDate(d.getDate() - (week.length - i));
    return { date: day.toLocaleDateString('en-CA'), kwh };
  });
  const watts = today[today.length - 1];
  const todayKwh = Math.round(today.reduce((s, w) => s + (w * 5) / 60, 0)) / 1000;
  return { entity: 'switch.demo', state: 'on', watts, stale: false, updated: ago(0.2 * MIN), todayKwh, today, slots: 288, since: null, days };
}

export function admin() {
  const services = SERVICES;
  return {
    demo: true,
    generatedAt: new Date().toISOString(),
    title: 'home-dashboard',
    host: 'tiny',
    problems: [
      { level: 'bad', title: 'Sonarr is failing its check', detail: 'HTTP 502 · Telegram alert sent', since: ago(14 * MIN), link: '/s/sonarr' },
      { level: 'warn', title: 'tiny · /srv/media is 87% full', detail: 'tiny', since: null },
      { level: 'warn', title: 'tiny: OS updates', detail: 'Reboot needed · kernel 6.8.0-49 installed', since: ago(5 * HOUR) },
      { level: 'warn', title: 'homelab: 2 to push', detail: 'betbot: 1 uncommitted', since: null }
    ],
    sidebar: services.map(({ check, ...s }) => s),
    hosts: [
      { name: 'tiny', model: 'Lenovo M920q · i7-8700T', online: true, cpu: 12, ram: { used: 9.8 * GB, total: 16 * GB }, temp: 41, uptime: 9 * 86400, diskPercent: 55, cpuHistory, containers: { running: 24, total: 25 }, power: demoPower({ base: 14, busy: 9, week: [null, null, 0.34, 0.36, 0.33, 0.41, 0.35] }) },
      process.env.DEMO_ROCKY_AWAKE ? { name: 'rocky', model: 'WSL2 on the desktop PC', sleeps: true, online: true, cpu: 7, ram: { used: 21 * GB, total: 128 * GB }, temp: null, uptime: 6 * 86400, diskPercent: null, cpuHistory: cpuHistory.map(v => v / 2), containers: { running: 10, total: 10 },
        gpu: { name: 'NVIDIA GeForce RTX 4090', util: 12, memUsed: 6 * GB, memTotal: 24 * GB, temp: 48, watts: 61 },
        disks: [{ label: 'C:', used: 1.1e12, total: 2e12, percent: 55 }, { label: 'D: Games', used: 3.1e12, total: 4e12, percent: 78 }, { label: 'E:', used: 0.4e12, total: 4e12, percent: 10 }, { label: 'F: Media', used: 3.46e12, total: 4e12, percent: 87 }],
        power: demoPower({ base: 95, busy: 140, asleep: [[0, 7.5]], week: [1.9, 2.4, 1.2, 2.8, 2.2, 3.1, 1.7] }) } : { name: 'rocky', model: 'WSL2 on the desktop PC', sleeps: true, online: false, lastSeen: ago(9 * HOUR), cpu: null, ram: null, temp: null, uptime: null, diskPercent: null, cpuHistory: [], containers: null, power: demoPower({ base: 95, busy: 140, asleep: [[0, 7.5], [-9, 24]], week: [1.9, 2.4, 1.2, 2.8, 2.2, 3.1, 1.7] }) }
    ],
    network: {
      internet: { up: true, latencyMs: 9 },
      adguard: { queries: 18402, blockedPercent: 21.4, topClient: 'living-room-tv' },
      tailscale: { online: 5, total: 7, exitNodes: [] },
      vpn: { provider: 'VPN', running: true, exitIp: '203.0.113.40', city: 'Sydney', country: 'Australia', org: 'Example Hosting', leak: false, homeChecked: true, asleep: false, link: '/s/qbittorrent' }
    },
    storage: {
      disks: [
        { host: 'tiny', label: 'tiny · NVMe', used: 141 * GB, total: 256 * GB, percent: 55 },
        { host: 'tiny', label: 'tiny · /srv/media', used: 3480 * GB, total: 4000 * GB, percent: 87 }
      ],
      backup: { id: 'restic-backup', name: 'restic backup', host: 'tiny', level: 'ok', result: 'OK', detail: '+2.1 GB', lastRun: ago(7 * HOUR) }
    },
    drives: [
      { host: 'tiny', name: 'nvme0', model: 'SAMSUNG MZVLB256HAHQ-000L7', type: 'nvme', capacity: 256 * 1e9, level: 'ok', result: 'Passed', temp: 42, powerOnHours: 1288, written: 2.11e12, wear: 0, mediaErrors: 0, reallocated: null, usage: { used: 55.8e9, total: 237.9e9 } },
      { host: 'tiny', name: 'sda', model: 'WDC WD40EFPX-68C6CN0', type: 'sat', capacity: 4e12, level: 'warn', result: 'Reallocated sectors', temp: 34, powerOnHours: 21944, written: 61.3e12, wear: null, mediaErrors: null, reallocated: 8, usage: { used: 3.48e12, total: 4e12 } }
    ],
    busiest: [
      { host: 'tiny', ramTotal: 16 * GB, running: 11, containers: [
        { name: 'homeassistant', cpu: 2.4, mem: 612e6, serviceId: 'home-assistant' },
        { name: 'open-webui', cpu: 1.1, mem: 1.21e9, serviceId: 'llm' },
        { name: 'betbot-engine', cpu: 0.9, mem: 388e6, serviceId: null },
        { name: 'adguard', cpu: 0.4, mem: 96e6, serviceId: 'adguard-home' },
        { name: 'gatus', cpu: 0.2, mem: 46e6, serviceId: 'gatus' },
        { name: 'betbot-recorder', cpu: 0.2, mem: 210e6, serviceId: null },
        { name: 'home-dashboard', cpu: 0.1, mem: 88e6, serviceId: null }
      ] }
    ],
    health: [
      { id: 'smart-nvme0n1', name: 'SMART self-test · nvme0n1', host: 'tiny', lastRun: ago(4 * 86400000), level: 'ok', result: 'Passed', detail: 'wear 4% · 38 °C' },
      { id: 'smart-sda', name: 'SMART self-test · sda (media)', host: 'tiny', lastRun: ago(6 * HOUR), level: 'ok', result: 'Passed', detail: '0 reallocated · 34 °C' },
      { id: 'fsck', name: 'Filesystem check at boot', host: 'tiny', lastRun: ago(9 * 86400000), level: 'ok', result: 'Clean', detail: 'ext4 · 2 volumes' },
      { id: 'kernel-disk-errors', name: 'Disk errors (kernel log)', host: 'tiny', lastRun: ago(5 * MIN), level: 'ok', result: 'None', detail: 'last 7 days' },
      { id: 'restic-check', name: 'restic repository check', host: 'tiny', lastRun: ago(3 * 86400000), level: 'ok', result: 'OK', detail: '5% of data read' },
      { id: 'systemd-failed', name: 'Failed systemd units', host: 'tiny', lastRun: ago(MIN), level: 'ok', result: '0', detail: '' },
      { id: 'os-updates', name: 'OS updates', host: 'tiny', lastRun: ago(5 * HOUR), level: 'warn', result: 'Reboot needed', detail: 'kernel 6.8.0-49 installed' },
      { id: 'tls-cert', name: 'HTTPS certificate', host: 'tiny', lastRun: ago(2 * HOUR), level: 'ok', result: 'Valid', detail: 'expires in 62 d' }
    ],
    repos: [
      { name: 'home-dashboard', branch: 'revamp', lastPush: ago(20 * MIN), dirty: 0, ahead: 0, state: 'Up to date', level: 'ok' },
      { name: 'homelab', branch: 'main', lastPush: ago(2 * 86400000), dirty: 0, ahead: 2, state: '2 to push', level: 'warn' },
      { name: 'dotfiles', branch: 'main', lastPush: ago(8 * 86400000), dirty: 0, ahead: 0, state: 'Up to date', level: 'ok' },
      { name: 'betbot', branch: 'linux-port', lastPush: ago(6 * 86400000), dirty: 1, ahead: 0, state: '1 uncommitted', level: 'warn' }
    ],
    syncthing: {
      thisDevice: 'tiny',
      devicesOnline: 2,
      devicesTotal: 3,
      devicesAsleep: ['rocky'],
      folders: [
        { id: 'albyte', label: 'Albyte', devices: ['tiny', 'rocky', 'BMS0090'], state: 'up to date', level: 'ok', lastChange: ago(4 * MIN), needBytes: 0 },
        { id: 'appdata', label: 'appdata-backup', devices: ['tiny'], state: 'up to date', level: 'ok', lastChange: ago(7 * HOUR), needBytes: 0 },
        { id: 'rocky-backup', label: 'rocky-backup', devices: ['tiny', 'rocky'], state: 'up to date · rocky asleep', level: 'ok', lastChange: ago(9 * HOUR), needBytes: 0 },
        { id: 'secrets', label: 'secrets', devices: ['tiny', 'rocky'], state: 'up to date', level: 'ok', lastChange: ago(3 * 86400000), needBytes: 0 }
      ]
    },
    checks: services.map(s => ({ ...s.check, serviceId: s.id, host: s.host, category: s.category, display: s.name })),
    home: {
      humidors: {
        limits: { humidity: [65, 70], temperature: [16, 21] },
        humidors: [
          { id: 'h5074_3ea3', name: 'Humidor 1', humidity: 69, temperature: 18.4, battery: 81, updated: ago(2 * MIN), status: { level: 'ok', label: 'in range' } },
          { id: 'h5074_9b21', name: 'Humidor 2', humidity: 66, temperature: 19.1, battery: 64, updated: ago(4 * MIN), status: { level: 'ok', label: 'in range' } }
        ]
      },
      betbot: { live: true, todayPnlCents: 1240, sinceArmPnlCents: 3175, openOrders: 3, recorder: 'running', lastError: null }
    },
    claude: {
      fetchedAt: ago(2 * MIN),
      stale: null,
      fiveHour: { utilization: 22, resetsAt: new Date(Date.now() + 40 * MIN).toISOString() },
      sevenDay: { utilization: 48, resetsAt: new Date(Date.now() + 3 * 86400000).toISOString() },
      sevenDayOpus: null,
      nudges: [{ window: '5-hour', unusedPct: 78, resetsAt: new Date(Date.now() + 40 * MIN).toISOString() }]
    },
    vault: {
      label: 'Albyte',
      notes: 112,
      newCount: 2,
      updatedCount: 3,
      recent: [
        { title: '2026-11-16-claude-home-dashboard-usage', folder: 'logs', kind: 'new', modified: ago(12 * MIN) },
        { title: 'home-dashboard', folder: 'projects', kind: 'updated', modified: ago(15 * MIN) },
        { title: 'dotfiles', folder: 'projects', kind: 'updated', modified: ago(2 * HOUR) }
      ]
    },
    solar: analyse(demoForecast(), DEMO_SOLAR),
    hangar: demoHangar(),
    llm: demoLlm(),
    today: {
      streams: { streams: 2, transcoding: 1 },
      requests: { pending: 3 },
      added: { episodes: 12, films: 2 },
      uptime: 0.997
    }
  };
}

export function service(id) {
  const s = SERVICES.find(x => x.id === id);
  if (!s) return null;
  const extras = {
    sonarr: [
      { title: 'Queue', rows: [{ label: 'The Coastline · S2 E5', value: 'downloading 64%' }, { label: 'Night Kitchen · S1 E8', value: 'queued' }, { label: 'Harbour Patrol · S4 E1', value: 'importing' }], empty: 'Nothing in the queue' },
      { title: 'Airing soon', rows: [{ label: 'Night Kitchen · S1 E9', value: 'Mon 8:30 pm' }, { label: 'The Coastline · S2 E6', value: 'Wed 7:00 pm' }], empty: 'Nothing in the next 7 days' }
    ],
    hangar: hangarExtras(demoHangar()),
    llm: llmExtras(demoLlm()),
    syncthing: [
      { title: 'Devices · 3 of 5 online', rows: [
        { label: 'laptop', value: 'online', level: 'ok' },
        { label: 'nas', value: 'online · behind in 1 folder', level: 'warn' },
        { label: 'desktop', value: 'asleep · seen 7 h ago', level: 'off' },
        { label: 'phone', value: 'offline · seen 3 days ago', level: 'warn' }
      ], empty: 'No other devices' },
      { title: 'Notes · up to date · desktop offline', rows: [
        { label: 'laptop', value: 'up to date', level: 'ok' },
        { label: 'desktop', value: 'asleep · seen 7 h ago, was up to date', level: 'off' },
        { label: 'phone', value: 'offline · seen 3 days ago, was 96.4%', level: 'warn' }
      ], empty: '' },
      { title: 'Photos · syncing', rows: [{ label: 'nas', value: '82.5% · 1.4 GB behind', level: 'warn' }], empty: '' }
    ],
    qbittorrent: [
      { title: 'VPN (kill switch)', rows: [
        { label: 'Tunnel', value: 'up', level: 'ok' },
        { label: 'Exit', value: 'Sydney, Australia', level: 'ok' },
        { label: 'Exit IP', value: '203.0.113.40' },
        { label: 'Home IP hidden', value: 'yes', level: 'ok' }
      ], empty: '' },
      { title: 'Transfers', rows: [
        { label: 'Connection', value: 'connected', level: 'ok' },
        { label: 'Down / up', value: '2.4 MB/s / 310 KB/s' },
        { label: 'Downloading', value: '2' },
        { label: 'Seeding', value: '31' }
      ], empty: '' }
    ],
    'adguard-home': [
      { title: 'Top clients', rows: [{ label: 'living-room-tv', value: '4,812' }, { label: 'iphone181', value: '3,105' }, { label: 'rocky', value: '2,644' }], empty: 'No queries' },
      { title: 'Most blocked', rows: [{ label: 'telemetry.example-tv.com', value: '1,921' }, { label: 'ads.example.net', value: '640' }], empty: 'Nothing blocked' }
    ]
  }[id] || null;
  return {
    demo: true,
    generatedAt: new Date().toISOString(),
    service: { id: s.id, category: s.category, name: s.name, host: s.host, url: s.url, container: s.id },
    status: s.status,
    check: { ...s.check, uptime24h: s.check.uptime24h },
    container: { name: s.id, image: `lscr.io/linuxserver/${s.id}:latest`, state: 'running', status: 'Up 2 days', health: null },
    extras
  };
}

// ---- Kiosk ----
const state = {
  lights: { 'light.living_room': true, 'light.kitchen': true, 'light.porch': false, 'light.bedroom': false },
  climate: { target: 23, mode: 'cool' },
  tasks: {
    t1: { list: 'family', title: 'Pay the water bill', due: 0, done: false },
    t2: { list: 'family', title: 'Book the car service', due: 2, done: false },
    t3: { list: 'family', title: 'Sign the school excursion form', due: 0, done: true },
    t4: { list: 'family', title: 'Water the vegie patch', due: null, done: false },
    t5: { list: 'family', title: 'Return library books', due: 4, done: false },
    s1: { list: 'shopping', title: 'Puff pastry', due: null, done: false },
    s2: { list: 'shopping', title: 'Leeks', due: null, done: false },
    s3: { list: 'shopping', title: 'Milk', due: null, done: false },
    a1: { list: 'alby', title: 'Renew car rego', due: 6, done: false }
  }
};

function at(dayOffset, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}
function dateOnly(dayOffset) {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  return d.toLocaleDateString('en-CA');
}

export function kiosk() {
  const lists = [['family', 'Family'], ['shopping', 'Shopping'], ['alby', 'Alby']].map(([id, name]) => ({
    id,
    name,
    items: Object.entries(state.tasks).filter(([, t]) => t.list === id).map(([tid, t]) => ({
      id: tid,
      title: t.title,
      due: t.due == null ? null : `${dateOnly(t.due)}T00:00:00.000Z`,
      done: t.done,
      completedAt: t.done ? ago(40 * MIN) : null
    })).sort((a, b) => Number(a.done) - Number(b.done))
  }));
  return {
    demo: true,
    generatedAt: new Date().toISOString(),
    weather: {
      now: { temp: 24, text: 'Mostly sunny', icon: 'sun', uvMax: 9 },
      today: { max: 27, min: 15 },
      days: [
        { date: dateOnly(1), max: 27, min: 16, text: 'Clear', icon: 'sun' },
        { date: dateOnly(2), max: 22, min: 14, text: 'Partly cloudy', icon: 'partly' },
        { date: dateOnly(3), max: 19, min: 12, text: 'Rain', icon: 'rain' }
      ]
    },
    calendar: [
      { id: 'e1', title: 'Swimming pickup', location: 'Aquatic centre', allDay: false, start: at(0, 17, 30), end: at(0, 18) },
      { id: 'e2', title: 'Movie night', location: 'Living room', allDay: false, start: at(0, 19), end: at(0, 21) },
      { id: 'e3', title: 'Grocery delivery', location: null, allDay: true, start: dateOnly(1), end: dateOnly(2) },
      { id: 'e4', title: 'Saturday sport', location: 'Oval 2', allDay: false, start: at(1, 9), end: at(1, 11) },
      { id: 'e5', title: "Lunch at Nan's", location: null, allDay: false, start: at(1, 12, 30), end: at(1, 15) }
    ],
    tasks: lists,
    bins: { date: dateOnly(1), weekday: 'tuesday', tonight: true, isToday: false, streams: [{ name: 'General waste', colour: 'red' }, { name: 'Recycling', colour: 'yellow' }] },
    people: [
      { name: 'Alby', home: true, place: 'Home', since: ago(3 * HOUR) },
      { name: 'Person 2', home: true, place: 'Home', since: ago(5 * HOUR) },
      { name: 'Person 3', home: false, place: 'Out', since: ago(2 * HOUR) }
    ],
    dinner: { title: 'Chicken and leek pie', minutes: 45, servings: 4 },
    house: {
      scenes: [
        { id: 'scene.movie_night', name: 'Movie night' },
        { id: 'scene.dinner', name: 'Dinner' },
        { id: 'scene.bedtime', name: 'Bedtime' },
        { id: 'scene.leaving_home', name: 'Leaving home' }
      ],
      lights: Object.entries(state.lights).map(([id, on]) => ({
        id,
        name: { 'light.living_room': 'Living', 'light.kitchen': 'Kitchen', 'light.porch': 'Porch', 'light.bedroom': 'Bedroom' }[id],
        on,
        brightness: on && id === 'light.living_room' ? 70 : null
      })),
      climate: [{ id: 'climate.living_room', name: 'Air conditioner', mode: state.climate.mode, action: state.climate.mode === 'off' ? 'off' : 'cooling', target: state.climate.target, current: 25, min: 18, max: 26 }],
      humidors: [{ name: 'Humidor 1', humidity: 69, ok: true, label: 'in range' }, { name: 'Humidor 2', humidity: 66, ok: true, label: 'in range' }],
      humidorRange: [65, 70]
    },
    media: {
      resume: [
        { id: 'demo1', title: 'The Coastline', detail: 'S2 E4', minutesLeft: 18, progress: 64 },
        { id: 'demo2', title: 'Night Kitchen', detail: 'S1 E7', minutesLeft: 41, progress: 20 },
        { id: 'demo3', title: 'Small Engines', detail: 'Film', minutesLeft: 9, progress: 88 },
        { id: 'demo4', title: 'Harbour Patrol', detail: 'S4 E1', minutesLeft: 52, progress: 5 }
      ],
      requests: [
        { title: 'Harbour Patrol, season 4', status: 'Ready to watch', ready: true, added: ago(3 * 86400000) },
        { title: 'The Long Field', status: 'Downloading', ready: false, added: ago(86400000) },
        { title: 'Paper Moons, season 1', status: 'Waiting for release', ready: false, added: ago(2 * HOUR) }
      ]
    },
    system: {
      level: 'warn',
      headline: 'Almost everything is working',
      message: "New TV downloads isn't working right now. Alby has been sent an alert.",
      services: [
        { name: 'Movies & TV', ok: true, note: 'OK' },
        { name: 'Requests', ok: true, note: 'OK' },
        { name: 'Home controls', ok: true, note: 'OK' },
        { name: 'Recipes', ok: true, note: 'OK' },
        { name: 'New TV downloads', ok: false, note: 'Not working · Alby has been told' },
        { name: 'Internet', ok: true, note: 'OK' }
      ]
    },
    solar: analyse(demoForecast(), DEMO_SOLAR)
  };
}

export function action(body) {
  const { action: kind, id } = body || {};
  if (kind === 'light' && id in state.lights) state.lights[id] = !state.lights[id];
  else if (kind === 'climate') {
    if (body.value === 'off') state.climate.mode = 'off';
    else { state.climate.mode = 'cool'; state.climate.target = Math.min(26, Math.max(18, state.climate.target + Number(body.value))); }
  } else if (kind === 'task' && state.tasks[id]) state.tasks[id].done = body.done === true;
  else if (kind !== 'scene') {
    const err = new Error('unknown action');
    err.name = 'BadAction';
    throw err;
  }
}
