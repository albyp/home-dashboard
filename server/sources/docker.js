import Docker from 'dockerode';
import { cached } from '../lib/cache.js';

// Docker on each host is read through a read-only socket proxy
// (linuxserver/socket-proxy with CONTAINERS=1, POST=0). Never the raw socket.
const clients = new Map();

function client(endpoint) {
  if (!clients.has(endpoint)) {
    const u = new URL(endpoint.replace(/^tcp:/, 'http:'));
    clients.set(endpoint, new Docker({ host: u.hostname, port: Number(u.port || 2375), protocol: 'http', timeout: 4000 }));
  }
  return clients.get(endpoint);
}

export function getContainers(host) {
  if (!host.docker) return null;
  return cached(`docker:${host.name}`, async () => {
    const list = await client(host.docker).listContainers({ all: true });
    return list
      .filter(c => c.Labels?.['dashboard.hide'] !== 'true')
      .map(c => ({
        name: c.Names[0].replace(/^\//, ''),
        image: c.Image,
        state: c.State,
        status: c.Status,
        health: c.Status.match(/\((healthy|unhealthy|health: starting)\)/)?.[1] || null,
        project: c.Labels?.['com.docker.compose.project'] || null,
        created: c.Created
      }));
  });
}

// CPU and memory per running container, for "Busiest containers". Docker's stats
// endpoint takes about a second per container (it waits for a second sample), so
// they are read in parallel and kept for a minute.
export function getContainerStats(host) {
  if (!host.docker) return null;
  return cached(`docker-stats:${host.name}`, async () => {
    const docker = client(host.docker);
    const running = (await docker.listContainers()).filter(c => c.Labels?.['dashboard.hide'] !== 'true');
    const rows = await Promise.all(running.map(async c => {
      try {
        return containerUsage(c.Names[0].replace(/^\//, ''), await docker.getContainer(c.Id).stats({ stream: false }));
      } catch {
        return null;
      }
    }));
    return rows.filter(Boolean).sort((a, b) => b.cpu - a.cpu);
  }, 60 * 1000);
}

// cpu: percent of the whole machine (all cores = 100), like the host tile.
// mem: what the container really holds, without reclaimable page cache.
export function containerUsage(name, s) {
  // Without a previous sample (first read after a start) there is no interval to measure: report idle
  const hasPrev = s.precpu_stats?.system_cpu_usage != null && s.precpu_stats?.cpu_usage?.total_usage != null;
  const cpuDelta = hasPrev ? s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage : 0;
  const sysDelta = (s.cpu_stats?.system_cpu_usage ?? 0) - (s.precpu_stats?.system_cpu_usage ?? 0);
  const cpu = sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * 100 : 0;
  const m = s.memory_stats || {};
  const cache = m.stats?.inactive_file ?? m.stats?.total_inactive_file ?? 0;
  const mem = m.usage != null ? Math.max(0, m.usage - cache) : null;
  return { name, cpu: Math.round(cpu * 10) / 10, mem };
}
