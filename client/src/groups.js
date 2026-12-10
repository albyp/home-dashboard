// Services grouped by machine, then by category.
// Machines follow the order of the Servers section; categories keep the order the
// config lists them in. Anything without a machine or category goes last, as "Other".
export function byMachine(items, hosts = []) {
  const order = hosts.map(h => h.name);
  const machines = [];
  for (const it of items || []) {
    const host = it.host || null;
    let m = machines.find(x => x.host === host);
    if (!m) machines.push(m = { host, name: host || 'Other', categories: [] });
    const cat = it.category || null;
    let c = m.categories.find(x => x.key === cat);
    if (!c) m.categories.push(c = { key: cat, name: cat || 'Other', items: [] });
    c.items.push(it);
  }
  const rank = h => (h == null ? Infinity : order.includes(h) ? order.indexOf(h) : order.length);
  machines.sort((a, b) => rank(a.host) - rank(b.host));
  for (const m of machines) m.categories.sort((a, b) => (a.key == null) - (b.key == null));
  return machines;
}
