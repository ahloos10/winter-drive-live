// The page: loads every feed, rates the trip and draws it. Feed text only ever goes in through textContent.
import * as C from './core.js';
const { H, PLACES, MILES, NAMES } = C;
const $ = id => document.getElementById(id), KEY = ['go', 'caution', 'unknown', 'nogo'];
const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter(k => k != null)); return n; };
const fmt = (t, o) => new Date(t).toLocaleString('en-US', { timeZone: 'America/Chicago', ...o });
const time = t => fmt(t, { hour: 'numeric', minute: '2-digit' }).replace(':00', '');
const when = t => `${fmt(t, { weekday: 'short' })} ${time(t)}`;
const day = t => fmt(t, { year: 'numeric', month: 'numeric', day: 'numeric' });
const range = (a, b) => a === b ? when(a) : `${when(a)} to ${day(a) === day(b) ? time(b) : when(b)}`;
const val = (x, unit, d = 0) => x == null ? 'not given' : x.toFixed(d) + unit;
const tag = r => el('b', 'tag ' + KEY[r], NAMES[r]);
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const reasons = x => x.why.slice(0, 3).join('; ') || 'no hazards in the data';
const store = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };

let D = null, trip = 0, place = 0, metric = 'temp', filter = 'all', photos = [], round = 0, picked = false;

// ---------- refresh ----------
async function refresh() {
  const id = ++round, now = Date.now(), btns = document.querySelectorAll('.refresh');
  let done = 0, total = 0; const failed = [];
  btns.forEach(b => { b.disabled = true; b.textContent = 'Refreshing'; });
  const say = s => $('status').textContent = s;
  const safe = async (name, p) => {
    total++;
    try { return await p; } catch (e) { failed.push(`${name} (${e.message || e.name})`); return null; }
    finally { done++; if (id === round) say(`Loading forecasts and road reports, ${done} of ${total}`); }
  };
  const each = (name, fn) => Promise.all(PLACES.map(p => safe(`${name}, ${p[0]}`, fn(p))));
  try {
    const cams = Promise.all([safe('Iowa cameras', C.camerasIA()), safe('Nebraska cameras', C.camerasNE()), safe('Iowa plow photos', C.plows(now))]);
    const [fcs, als, obs, roads, surface, incidents] = await Promise.all([each('Forecast', C.forecast), each('Alerts', C.alerts), each('Past precipitation', p => C.observed(p, now)),
      safe('Road reports', C.roads()), safe('Pavement sensors', C.surface()), safe('Incidents', C.incidents(now))]);
    if (fcs.every(f => !f) && D) say('Could not refresh. Check your connection. Showing the last update.');
    else {
      const chosen = D?.trips[trip].start;
      fcs.forEach((f, i) => C.addPast(f, obs[i], now));
      const top = Math.floor(now / H) * H, starts = [now, ...Array.from({ length: C.HOURS - 1 }, (_, i) => top + (i + 1) * H)];
      D = { now, t0: top / H, fcs, als, roads, surface, incidents, trips: starts.map(s => C.rateTrip(s, MILES, fcs, als, roads, incidents, now)) };
      // Keep the hour someone was looking at; otherwise start with leaving now.
      trip = picked ? Math.max(0, D.trips.findLastIndex(x => Math.floor(x.start / H) <= Math.floor(chosen / H))) : 0;
      draw();
    }
    const [ia, ne, plow] = await cams;
    if (ia || ne || plow || !photos.length) await loadPhotos([...(ia || []), ...(ne || [])], plow || [], now, say);
    if (fcs.some(f => f)) say('');
    $('sources').textContent = (failed.length ? `Not loaded: ${failed.join('; ')}.` : `All ${total} data requests loaded.`);
  } catch (e) {
    say(`Something went wrong while refreshing (${e.message}). Try again.`);
  } finally {
    btns.forEach(b => { b.disabled = false; b.textContent = 'Refresh forecast and photos'; });
    $('page').hidden = !D;
    ages();
  }
}

// ---------- photos ----------
const loadImage = url => new Promise((ok, bad) => {
  const im = new Image(), timer = setTimeout(() => { im.src = ''; bad(new Error('timeout')); }, 15000);
  im.onload = () => { clearTimeout(timer); im.naturalWidth > 50 ? ok(im) : bad(new Error('empty')); };
  im.onerror = () => { clearTimeout(timer); bad(new Error('missing')); };
  im.src = url;
});
/** First camera in the list that really returns a picture. The added number stops the phone reusing an old copy. */
async function firstWorking(cams, now) {
  for (const c of cams) {
    try { return { ...c, im: await loadImage(c.group === 'plow' ? c.url : `${c.url}?t=${now}`), loaded: Date.now() }; } catch { /* try the next one */ }
  }
  return null;
}
async function loadPhotos(cams, plowList, now, say) {
  const slots = [...C.photoSlots(cams, now), ...plowList.map(p => ({ cams: [p], plow: true }))], out = Array(slots.length).fill(null);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < slots.length) {
      const i = next++;
      out[i] = await firstWorking(slots[i].cams, now);
      say(`Loading road photos, ${++done} of ${slots.length}`);
    }
  }));
  if (out.every(p => !p) && photos.length) return;
  photos = out.filter(Boolean);
  const nodes = plow => slots.map((s, i) => !!s.plow !== plow ? null : out[i] ? figure(out[i]) : s.plow ? null :
    el('div', 'gap', el('b', '', 'No working camera'), el('span', 'small', `Miles ${s.from.toFixed(0)} to ${s.to.toFixed(0)}`))).filter(Boolean);
  $('photos').replaceChildren(...nodes(false));
  $('plows').replaceChildren(...nodes(true));
  applyFilter();
  if (D) drawTrip();
}
const caption = p => [p.label, `Mile ${p.mile.toFixed(0)}, near ${C.nearTown(p.mile)}. ${p.src}`];
const stamp = p => p.taken ? timeAgo(p.taken, true) : el('span', '', `Loaded ${when(p.loaded)}`);
const timeAgo = (t, photo) => { const n = el('time', '', when(t)); n.dataset.t = t; if (photo) n.dataset.photo = 1; return n; };
function figure(p) {
  const [a, b] = caption(p), btn = el('button', '', p.im), f = el('figure', '', btn, el('figcaption', '', el('b', '', a), el('br'), b, el('br'), stamp(p)));
  p.im.alt = `Road camera: ${p.label}`;
  f.dataset.cap = `${p.group === 'plow' ? 'Plow, ' : ''}${C.nearTown(p.mile)}, mile ${p.mile.toFixed(0)}`; // short label on the TV page
  btn.setAttribute('aria-label', `Enlarge photo, ${p.label}`);
  btn.onclick = () => openPhoto(p);
  p.node = f;
  return f;
}
function applyFilter() {
  let n = 0;
  for (const p of photos) { p.node.hidden = filter !== 'all' && p.group !== filter; n += !p.node.hidden; }
  document.querySelectorAll('.gap').forEach(g => g.hidden = filter !== 'all');
  $('plowbox').hidden = !photos.some(p => p.group === 'plow' && !p.node.hidden);
  $('count').textContent = n ? `${n} photos` : 'No photos from this source right now.';
  document.querySelectorAll('#filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
}
document.querySelectorAll('#filter button').forEach(b => b.onclick = () => { filter = b.dataset.f; applyFilter(); });

// ---------- photo viewer ----------
let shown = [], at = 0, x0 = null;
const dlg = $('viewer');
const show = i => {
  at = (i + shown.length) % shown.length;
  const p = shown[at], [a, b] = caption(p);
  $('vimg').src = p.im.src; $('vimg').alt = p.im.alt;
  $('vcap').replaceChildren(el('b', '', a), el('br'), b, el('br'), stamp(p));
  $('vnum').textContent = `${at + 1} of ${shown.length}`;
  ages();
};
const openPhoto = p => { shown = photos.filter(x => !x.node.hidden); if (!shown.includes(p)) shown = photos; show(shown.indexOf(p)); if (!dlg.open) dlg.showModal(); };
$('vprev').onclick = () => show(at - 1);
$('vnext').onclick = () => show(at + 1);
$('vclose').onclick = () => dlg.close();
dlg.onkeydown = e => { if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); };
$('vimg').onpointerdown = e => x0 = e.clientX;
$('vimg').onpointerup = e => { if (x0 != null && Math.abs(e.clientX - x0) > 40) show(at + (e.clientX < x0 ? 1 : -1)); x0 = null; };

// ---------- whole page ----------
function draw() {
  const n = D.trips[0], picks = C.recommend(D.trips);
  $('page').hidden = false;
  $('updated').replaceChildren('Updated ', timeAgo(D.now));
  $('title').textContent = ['Good to go now', 'Drive with caution now', 'Not enough data to say go', "Don't leave right now"][n.rating];
  $('lead').textContent = `${n.why.length ? `Near ${PLACES[n.worst][0]}: ` : ''}${n.why.length ? reasons(n) : 'No hazards in the data'}. Leaving now, you would arrive about ${time(n.arrive)}.`;

  const cards = [...picks].sort((a, b) => a.first.start - b.first.start).map((p, i) => {
    const b = el('button', 'link', 'Show this trip');
    b.onclick = () => { trip = D.trips.indexOf(p.best); picked = true; drawTrip(); $('leave')?.scrollIntoView({ block: 'start' }); };
    return el('div', '', el('span', 'small', picks.length < 2 ? 'Best window to leave' : i ? 'Later window' : 'Next window to leave'),
      el('strong', '', range(p.first.start, p.last.start)), tag(p.best.rating),
      el('p', 'small', `${cap(reasons(p.best))}. Leave ${when(p.best.start)}, arrive about ${time(p.best.arrive)}.`), b);
  });
  if (!cards.length) cards.push(el('div', '', el('strong', '', 'No good window in the next 72 hours')));
  $('picks').replaceChildren(...cards);

  const days = new Map();
  D.trips.forEach((x, i) => { const k = day(x.start); if (!days.has(k)) days.set(k, []); days.get(k).push([+fmt(x.start, { hour: 'numeric', hourCycle: 'h23' }), i]); });
  $('strip').replaceChildren(...[...days.values()].map(list => {
    const cells = Array.from({ length: 24 }, () => el('i', 'none'));
    for (const [h, i] of list) {
      const b = cells[h] = el('button', KEY[D.trips[i].rating]);
      b.dataset.i = i; b.setAttribute('aria-label', `${when(D.trips[i].start)}, ${NAMES[D.trips[i].rating]}`);
      b.onclick = () => { trip = i; picked = true; drawTrip(); };
    }
    return el('div', 'day', el('span', '', fmt(D.trips[list[0][1]].start, { weekday: 'short' })), el('div', 'hrs', ...cells));
  }));
  $('dep').max = D.trips.length - 1;
  $('blocks').replaceChildren(...C.windows(D.trips).map(g => {
    const w = g.reduce((a, b) => b.pen > a.pen ? b : a);
    return el('li', '', tag(g[0].rating), el('b', '', range(g[0].start, g.at(-1).start)), el('br'), el('span', 'dim', `${w.why.length ? `Worst near ${PLACES[w.worst][0]}: ` : ''}${reasons(w)}`));
  }));

  $('incidents').replaceChildren(...(D.incidents?.length ? [...D.incidents].sort((a, b) => a.old - b.old || a.opposite - b.opposite || a.mile - b.mile).map(x => el('li', '',
    el('b', '', `${x.route}, mile ${x.mile.toFixed(0)} near ${C.nearTown(x.mile)}`), x.opposite ? ' (other direction)' : '', el('br'), x.text, el('br'),
    el('span', 'dim small', `${x.src}, updated ${x.updated}${x.old ? '. Old entry, probably long-term construction' : ''}`)))
    : [el('li', '', D.incidents ? 'None reported on the route.' : 'Crash and closure reports could not be loaded. Check 511 before leaving.')]));

  const seen = new Map();
  D.als.forEach((a, i) => (a || []).forEach(x => { const k = `${x.event}|${x.text}`; if (!seen.has(k)) seen.set(k, { ...x, at: [] }); seen.get(k).at.push(PLACES[i][0]); }));
  $('alerts').replaceChildren(...(seen.size ? [...seen.values()].map(x => el('details', '', el('summary', '', `${x.event}: ${x.at.join(', ')}. ${when(x.start)} to ${when(x.end)}`), el('pre', '', x.text)))
    : D.als.some(a => a) ? [el('p', '', 'None active.')] : []), ...(D.als.some(a => !a) ? [el('p', 'stale', 'Alerts could not be loaded for part of the route.')] : []));

  const heads = ['Place', 'Road now', 'Pavement now', 'Snow, next 24 hr', 'Top gust', 'Lowest visibility', 'Lowest wind chill'];
  $('places').replaceChildren(...PLACES.map(([name], i) => {
    const [lo, hi] = C.span(i), here = x => lo <= x.mile && x.mile < hi, f = D.fcs[i], next = k => f ? Array.from({ length: 24 }, (_, j) => f[k].get(D.t0 + j)).filter(x => x != null) : [];
    const rd = [...new Set((D.roads || []).filter(here).map(r => r.cond))].sort((a, b) => C.rateRoad(b) - C.rateRoad(a)), sf = (D.surface || []).filter(here);
    const least = (k, u, d) => next(k).length ? val(Math.min(...next(k)), u, d) : 'not given';
    const cells = [name, rd.join(', ') || 'no report', sf.length ? `${Math.min(...sf.map(s => s.temp)).toFixed(0)}°F, ${[...new Set(sf.map(s => (s.cond || 'unknown').toLowerCase()))].join(', ')}` : 'no sensor',
      f ? `${next('snow').reduce((a, b) => a + b, 0).toFixed(1)} in` : 'missing', f ? `${Math.max(0, ...next('gust')).toFixed(0)} mph` : 'missing', least('vis', ' mi', 1), least('chill', '°F')];
    return el('tr', '', ...cells.map((c, j) => { const td = el('td', '', c); td.dataset.l = heads[j]; return td; }));
  }));
  changes(n, picks);
  drawTrip();
}

function changes(n, picks) {
  const best = picks[0] ? Math.floor(picks[0].best.start / H) * H : null, old = store.get('winter-drive');
  const cur = { at: D.now, r: n.rating, best, alerts: [...new Set(D.als.flatMap((a, i) => (a || []).map(x => `${x.event}, ${PLACES[i][0]}`)))].sort(), roads: Object.fromEntries((D.roads || []).map(r => [r.name, r.cond])) };
  store.set('winter-drive', cur);
  const out = [];
  if (old) {
    if (old.r !== cur.r) out.push(`Leaving now went from ${NAMES[old.r]} to ${NAMES[cur.r]}.`);
    if (old.best !== best) out.push(`Best departure moved from ${old.best ? when(old.best) : 'none'} to ${best ? when(best) : 'none'}.`);
    if (D.als.every(a => a)) {
      cur.alerts.filter(a => !old.alerts.includes(a)).forEach(a => out.push(`New: ${a}.`));
      old.alerts.filter(a => !cur.alerts.includes(a)).forEach(a => out.push(`Ended: ${a}.`));
    }
    Object.entries(cur.roads).filter(([k, v]) => old.roads[k] && old.roads[k] !== v).slice(0, 12).forEach(([k, v]) => out.push(`${k}: ${old.roads[k]} to ${v}.`));
  }
  $('changes').replaceChildren(...(out.length ? out : [old ? `No meaningful change since ${when(old.at)}.` : 'First visit on this device. Changes will show here after your next refresh.']).map(x => el('li', '', x)));
}

// ---------- chosen departure ----------
function drawTrip() {
  const t = D.trips[trip], road = photos.filter(p => p.group !== 'plow');
  $('dep').value = trip;
  $('dep').setAttribute('aria-valuetext', `${when(t.start)}, ${NAMES[t.rating]}`);
  document.querySelectorAll('.hrs button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.i === trip));
  $('dtag').className = 'tag ' + KEY[t.rating]; $('dtag').textContent = NAMES[t.rating];
  $('dtitle').textContent = `Leave ${when(t.start)}, arrive ${when(t.arrive)}`;
  $('dwhy').textContent = t.why.length ? `Worst near ${PLACES[t.worst][0]}: ${t.why.join('; ')}` : 'No hazards in the data.';
  $('stops').replaceChildren(...t.stops.map((s, i) => {
    const name = PLACES[i][0], f = D.fcs[i], g = k => f?.[k].get(Math.floor(s.t / H)), li = el('li', 'stop');
    const p = road.length ? road.reduce((a, b) => Math.abs(b.mile - MILES[i]) < Math.abs(a.mile - MILES[i]) ? b : a) : null;
    if (p) {
      const im = el('img'), b = el('button', 'thumb', im);
      im.src = p.im.src; im.alt = ''; b.setAttribute('aria-label', `Current road photo near ${name}`); b.onclick = () => openPhoto(p); li.append(b);
    } else li.append(el('span'));
    const more = el('button', 'link', 'See 72-hour forecast');
    more.onclick = () => { place = i; $('place').value = i; pick = null; drawChart(); $('fc').scrollIntoView({ block: 'start' }); };
    li.append(el('div', '', el('div', 'row', el('b', '', name), el('span', 'dim', time(s.t)), tag(s.rating)),
      el('div', 'small', `${val(g('temp'), '°F')}, gusts ${val(g('gust'), ' mph')}, snow ${val(g('snow'), ' in/hr', 2)}, visibility ${val(g('vis'), ' mi', 1)}`),
      s.why.length ? el('div', 'small dim', s.why.slice(0, 3).join('; ')) : null, more));
    return li;
  }));
  drawChart();
}
const go = i => { if (!D) return; trip = Math.max(0, Math.min(D.trips.length - 1, i)); picked = true; drawTrip(); };
$('dep').oninput = e => go(+e.target.value);
$('back').onclick = () => go(trip - 1);
$('fwd').onclick = () => go(trip + 1);

// ---------- forecast chart: one measure at a time ----------
const M = { temp: ['Temperature', '°F', 0, 10], gust: ['Wind gusts', ' mph', 0, 40], snow: ['Snow per hour', ' in', 2, .2], vis: ['Visibility', ' mi', 1, 10] }, N = 76;
const sv = (t, a, text) => { const n = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in a) n.setAttribute(k, a[k]); if (text != null) n.textContent = text; return n; };
let pick = null, left = 34;
function drawChart() {
  if (!D || !$('chart').clientWidth) return;
  const [name, unit, dp, floor] = M[metric], f = D.fcs[place], at = (k, i) => f?.[k].get(D.t0 + i), v = Array.from({ length: N }, (_, i) => at(metric, i));
  const svg = $('chart'), z = parseFloat(getComputedStyle(svg).fontSize) / 13, W = svg.clientWidth, Ht = svg.clientHeight, L = left = 34 * z, B = 26 * z, T = 22 * z, nums = v.filter(x => x != null);
  const hi = Math.max(floor, ...nums), lo = Math.min(0, ...nums), bw = (W - L) / N, y = x => T + (hi - x) / (hi - lo) * (Ht - T - B);
  const arrive = Math.floor(D.trips[trip].stops[place].t / H) - D.t0, cur = pick ?? Math.min(arrive, N - 1), out = [];
  svg.setAttribute('viewBox', `0 0 ${W} ${Ht}`);
  for (const g of [lo, (hi + lo) / 2, hi]) out.push(sv('line', { x1: L, x2: W, y1: y(g), y2: y(g), class: 'grid' }), sv('text', { x: L - 5 * z, y: y(g) + 4 * z, 'text-anchor': 'end' }, g.toFixed(metric === 'snow' ? 1 : 0)));
  v.forEach((x, i) => {
    const t = (D.t0 + i) * H, px = L + i * bw;
    if (x != null) out.push(sv('rect', { x: px + .5, width: Math.max(1, bw - 1), y: Math.min(y(x), y(0)), height: Math.max(1, Math.abs(y(x) - y(0))), class: i === cur ? 'bar on' : 'bar' }));
    if (+fmt(t, { hour: 'numeric', hourCycle: 'h23' }) === 0) out.push(sv('line', { x1: px, x2: px, y1: T, y2: Ht - B + 4, class: 'grid' }), sv('text', { x: px + 4 * z, y: Ht - 8 * z }, fmt(t, { weekday: 'short' })));
  });
  if (arrive < N) { const x = L + (arrive + .5) * bw, end = x > W - 100 * z; out.push(sv('line', { x1: x, x2: x, y1: 14 * z, y2: Ht - B, class: 'you' }), sv('text', { x: x + (end ? -4 : 4) * z, y: 13 * z, 'text-anchor': end ? 'end' : 'start', class: 'youl' }, 'You pass here')); }
  svg.replaceChildren(...out);
  svg.setAttribute('aria-label', `${name} by hour at ${PLACES[place][0]}`);
  $('read').textContent = `${PLACES[place][0]}, ${when((D.t0 + cur) * H)}: ${val(v[cur], unit, dp)}`;
  $('ftable').replaceChildren(...Array.from({ length: Math.ceil(N / 3) }, (_, j) => j * 3).map(i => el('tr', '',
    ...[when((D.t0 + i) * H), val(at('temp', i), '°F'), val(at('gust', i), ' mph'), val(at('snow', i), ' in', 2), val(at('vis', i), ' mi', 1)].map(c => el('td', '', c)))));
}
const scrub = e => { const r = $('chart').getBoundingClientRect(); pick = Math.max(0, Math.min(N - 1, Math.floor((e.clientX - r.left - left) / (r.width - left) * N))); drawChart(); };
$('chart').onpointermove = $('chart').onpointerdown = scrub;
$('chart').onpointerleave = () => { pick = null; drawChart(); };
$('place').append(...PLACES.map((p, i) => { const o = el('option', '', p[0]); o.value = i; return o; }));
$('place').onchange = e => { place = +e.target.value; pick = null; drawChart(); };
document.querySelectorAll('#metric button').forEach(b => b.onclick = () => {
  metric = b.dataset.m; pick = null;
  document.querySelectorAll('#metric button').forEach(o => o.setAttribute('aria-pressed', o === b));
  drawChart();
});
new ResizeObserver(drawChart).observe($('chart').parentElement);

// ---------- ages ----------
function ages() {
  const ago = t => { const m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} days ago`; };
  document.querySelectorAll('time[data-t]').forEach(n => { n.textContent = `${when(+n.dataset.t)}, ${ago(+n.dataset.t)}`; n.classList.toggle('stale', !!n.dataset.photo && Date.now() - n.dataset.t > H / 2); });
  const late = D && Date.now() - D.now > H / 2;
  $('old').hidden = !late;
  if (late) $('oldmsg').textContent = `This update is from ${ago(D.now)}. Refresh before you decide.`;
}
setInterval(ages, 30000);
document.addEventListener('visibilitychange', ages);
document.querySelectorAll('.refresh').forEach(b => b.onclick = refresh);
refresh();
