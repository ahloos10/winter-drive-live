// Route, data feeds and ratings. No page code here, so it can be tested in Node.
// Thresholds are planning heuristics, not official safety limits. Mirrors config.py, sources.py and scoring.py.
export const HOURS = 72, H = 36e5;
const CRUISE = 66, NEAR_H = 3, SLOW = [1, 1.2, 1.2, 1.6], PHOTO_EVERY = 6;
export const GO = 0, CAUTION = 1, UNKNOWN = 2, NOGO = 3;
export const NAMES = ['GO', 'CAUTION', 'UNKNOWN', 'NO-GO'];

// Town-level points only: no home address is stored or sent anywhere.
export const PLACES = [['Ankeny', 41.720, -93.577], ['West Des Moines', 41.592, -93.780], ['De Soto', 41.540, -94.013],
  ['Stuart', 41.493, -94.318], ['Adair', 41.496, -94.640], ['Atlantic exits', 41.497, -95.000], ['Avoca', 41.498, -95.336],
  ['Council Bluffs', 41.232, -95.850], ['West Omaha', 41.157, -96.146], ['Ashland', 41.030, -96.297], ['Waverly', 40.905, -96.567], ['Lincoln', 40.796, -96.735]];
const LINE = [[41.720,-93.577],[41.650,-93.577],[41.652,-93.697],[41.649,-93.7365],[41.631,-93.7737],[41.603,-93.7767],[41.592,-93.780],
  [41.5917,-93.809],[41.540,-94.013],[41.493,-94.3185],[41.4968,-94.759],[41.497,-95.060],[41.4975,-95.222],[41.4986,-95.451],[41.4984,-95.578],
  [41.4406,-95.612],[41.3757,-95.676],[41.2798,-95.7846],[41.2322,-95.850],[41.2316,-95.911],[41.2227,-95.9826],[41.157,-96.146],[41.030,-96.297],
  [40.905,-96.567],[40.862,-96.643],[40.856,-96.710],[40.822,-96.757],[40.796,-96.735]];
const NOGO_ALERTS = new Set(['Blizzard Warning', 'Ice Storm Warning', 'Winter Storm Warning', 'Snow Squall Warning']);
const CAUTION_ALERTS = new Set(['Winter Weather Advisory', 'Winter Storm Watch', 'Blizzard Watch', 'Wind Advisory', 'High Wind Warning', 'Dense Fog Advisory', 'Cold Weather Advisory', 'Extreme Cold Warning']);

// ---------- route geometry ----------
const K = Math.cos(41.4 * Math.PI / 180), seg = (a, b) => Math.hypot((a[1] - b[1]) * K, a[0] - b[0]) * 69.05;
const CUM = [0];
LINE.slice(1).forEach((b, i) => CUM.push(CUM[i] + seg(LINE[i], b) * 1.02));
export const LENGTH = CUM.at(-1);
export function locate(lat, lon) {
  let best = [0, 9e9];
  for (let i = 0; i < LINE.length - 1; i++) {
    const a = LINE[i], b = LINE[i + 1], dx = (b[1] - a[1]) * K, dy = b[0] - a[0];
    const t = Math.max(0, Math.min(1, ((lon - a[1]) * K * dx + (lat - a[0]) * dy) / (dx * dx + dy * dy)));
    const off = seg([lat, lon], [a[0] + t * dy, a[1] + t * (b[1] - a[1])]);
    if (off < best[1]) best = [CUM[i] + t * (CUM[i + 1] - CUM[i]), off];
  }
  return best;
}
export const MILES = PLACES.map(p => locate(p[1], p[2])[0]);
export const nearTown = m => PLACES[MILES.reduce((b, x, i) => Math.abs(x - m) < Math.abs(MILES[b] - m) ? i : b, 0)][0];
/** Stretch of route each place stands for: [from, to). */
export const span = (i, miles = MILES) => [i ? (miles[i - 1] + miles[i]) / 2 : -1, i < miles.length - 1 ? (miles[i] + miles[i + 1]) / 2 : 9e9];

// ---------- feeds ----------
// no-store, so Refresh can never pass off a saved copy as a new update.
export async function getJSON(url, { tries = 3, cache = 'no-store' } = {}) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { cache, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (d?.error) throw new Error(String(d.error.message || d.error).slice(0, 100));
      return d;
    } catch (e) { if (i >= tries) throw e; await new Promise(r => setTimeout(r, 400 * i)); }
  }
}
/** Expand NWS intervals to a Map of hour number -> value. total=true splits amounts over the interval. */
export function hourly(layer, total, conv = x => x) {
  const out = new Map();
  for (const v of layer?.values || []) {
    const [start, dur] = v.validTime.split('/'), m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:\d+M)?)?$/.exec(dur);
    const n = m ? Math.max(1, (+m[1] || 0) * 24 + (+m[2] || 0)) : 1, t = Math.floor(Date.parse(start) / H);
    if (v.value != null) for (let i = 0; i < n; i++) out.set(t + i, conv(total ? v.value / n : v.value));
  }
  return out;
}
export function parseGrid(p) {
  const f = c => c * 9 / 5 + 32, inch = x => x / 25.4;
  return { temp: hourly(p.temperature, 0, f), chill: hourly(p.windChill, 0, f), gust: hourly(p.windGust, 0, k => k * .621371),
    snow: hourly(p.snowfallAmount, 1, inch), ice: hourly(p.iceAccumulation, 1, inch), qpf: hourly(p.quantitativePrecipitation, 1, inch),
    vis: hourly(p.visibility, 0, m => m / 1609.34), wx: hourly(p.weather) };
}
export async function forecast([, lat, lon]) {
  const p = await getJSON(`https://api.weather.gov/points/${lat},${lon}`, { cache: 'default' }); // the grid address rarely changes
  return parseGrid((await getJSON(p.properties.forecastGridData)).properties);
}
export async function alerts([, lat, lon]) {
  const d = await getJSON(`https://api.weather.gov/alerts/active?point=${lat},${lon}`);
  return d.features.map(f => f.properties).filter(p => p.status === 'Actual')
    .map(p => ({ event: p.event, text: p.description || '', start: Date.parse(p.onset || p.effective), end: Date.parse(p.ends || p.expires) }));
}
/** Measured precipitation for the last day or so. The forecast drops past hours, but fallen snow still matters. */
export async function observed([, lat, lon], now) {
  const day = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const get = d => getJSON(`https://mesonet.agron.iastate.edu/iemre/hourly/${d}/${lat.toFixed(3)}/${lon.toFixed(3)}/json`);
  const rows = (await Promise.all([get(day(now - 24 * H)), get(day(now))])).flatMap(d => d.data);
  return new Map(rows.filter(r => r.hourly_precip_in != null && r.air_temp_f != null && Date.parse(r.valid_utc) <= now)
    .map(r => [Math.floor(Date.parse(r.valid_utc) / H), { qpf: r.hourly_precip_in, snow: r.air_temp_f <= 34 ? r.hourly_precip_in * 10 : 0 }]));
}
/** Fill hours before the forecast starts, and flag the forecast when too little is known about them. */
export function addPast(fc, obs, now) {
  if (!fc) return fc;
  const h = Math.floor(now / H); let gaps = 0;
  for (let t = h - 24; t < h; t++) {
    const o = obs?.get(t);
    for (const k of ['snow', 'qpf']) if (!fc[k].has(t) && o) fc[k].set(t, o[k]);
    if (!fc.snow.has(t)) gaps++;
  }
  fc.pastUnknown = gaps > 6 ? h : null;
  return fc;
}
async function arc(service, geometry, extra = {}) {
  const q = new URLSearchParams({ geometry: '-96.95,40.7,-93.5,41.85', geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326, where: '1=1', outFields: '*', f: 'json', returnGeometry: !!geometry, ...extra }), out = [];
  for (let page = 0; page < 5; page++) { // long lists come in pages
    q.set('resultOffset', out.length);
    const d = await getJSON(`https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/${service}/FeatureServer/0/query?${q}`);
    out.push(...d.features);
    if (!d.exceededTransferLimit || !d.features.length) break;
  }
  return out;
}
const byMile = (a, b) => a.mile - b.mile;
export async function roads() {
  const [ia, ne] = await Promise.all([arc('511_IA_Road_Conditions_View'), arc('Midwest_Winter_Road_Conditions_View')]), out = [];
  const add = (lat, lon, name, cond) => { const [mile, off] = locate(lat, lon); if (off < 3) out.push({ mile, name, cond: (cond || '').replace(' Roadway Conditions', '') }); };
  for (const { attributes: a } of ia) if (['I-80', 'I-35'].includes(a.ROUTE_NAME))
    add((a.PRIMARY_LATITTUDE + a.SECONDARY_LATITUDE) / 2, (a.PRIMARY_LONGITUDE + a.SECONDARY_LONGITUDE) / 2, a.NAMEID, a.ROAD_CONDITION || a.HL_PAVEMENT_CONDITION);
  for (const { attributes: a } of ne) if (a.SOURCE === 'Nebraska DOT' && ['I-80', 'US 77'].includes(a.ROUTE_NAME))
    add((+a.PRIMARYLAT + +a.SECONDARYLAT) / 2, (+a.PRIMARYLONG + +a.SECONDARYLONG) / 2, a.SEGMENT_NAME, a.HEADLINE);
  return out.sort(byMile);
}
export async function surface() {
  return (await arc('RWIS_Surface_Data_View')).map(({ attributes: a }) => {
    const [mile, off] = locate(a.LATITUDE, a.LONGITUDE);
    return { mile, off, temp: a.SURFACE_TEMP, cond: a.SURFACE_CONDITION };
  }).filter(s => s.off < 2 && s.temp != null && s.temp !== 9999).sort(byMile);
}
/** Crashes, blockages and closures on the route. Routine roadwork and shoulder work is left out. */
export async function incidents(now) {
  const feeds = await Promise.all([['CARS511_Iowa_View', 'Iowa 511'], ['CARS511_NE_Events_View', 'Nebraska 511']].map(async ([s, src]) => (await arc(s, true)).map(f => [f, src])));
  const out = [], seen = new Set();
  for (const [{ attributes: a, geometry: g = {} }, src] of feeds.flat()) {
    const route = a.Route || '';
    if (!/^(I-80|I-35|US 77)\b/.test(route) || seen.has(a.ID)) continue;
    const text = (a.msg0 || a.phrase || '').replace(/(Closed|Blocked)(?=due)/g, '$1 ').trim();
    if (!/closed|blocked|crash|jackknif|impassable|stalled/i.test(text) || /shoulder/i.test(text)) continue;
    const pts = g?.x != null ? [[g.x, g.y]] : (g?.paths || []).flat(), step = Math.max(1, Math.floor(pts.length / 20));
    const pos = pts.filter((_, i) => i % step === 0).map(p => locate(p[1], p[0])).filter(p => p[1] < (route.startsWith('I-80') ? 3 : 1.5)).sort((x, y) => x[0] - y[0]);
    if (!pos.length) continue;
    seen.add(a.ID);
    // A full "closed" entry untouched for days is long-term construction, not today's closure.
    const m = /^(\d+)\/(\d+)\/(\d+)/.exec(a.UpdateDate || ''), old = !!m && now - new Date(+m[3], m[1] - 1, +m[2]) > 8 * 24 * H;
    out.push({ mile: pos[0][0], route, text, src, old, opposite: /\b(EB|NB)$/.test(route), crash: /crash|stalled|jackknif/i.test(text),
      full: /^\s*(closed|blocked|impassable)\s*$/i.test(a.phrase || '') && !old, updated: `${a.UpdateDate || ''} ${a.UpdateTime || ''}`.trim() });
  }
  return out.sort(byMile);
}

// ---------- photos ----------
const https = u => String(u).replace(/^http:/, 'https:');
// Every DOT road camera on the route, plus ones on crossing highways right beside it. Rest area, truck parking and weigh station views show parking lots, so they stay out.
const BESIDE = .3;
export async function camerasIA() {
  const out = [];
  for (const { attributes: a } of await arc('Traffic_Cameras_View')) {
    if (/parking|rest area|weigh station/i.test(`${a.Type} ${a.Desc_}`) || !a.ImageURL) continue;
    const [mile, off] = locate(a.latitude, a.longitude);
    if (off >= (/^I-(80|35)/.test(a.Route || '') ? 1.2 : BESIDE)) continue;
    let label = (a.Desc_ || 'Camera').replace(/^(DM|CB|WWD|RWIS) - |-Q$/g, '').replace('@ MM', 'mile');
    if (a.Type === 'RWIS') label += ', ' + (a.ImageName || '').split(': ').pop();
    out.push({ mile, label, url: https(a.ImageURL), src: 'Iowa DOT', group: 'ia', taken: null });
  }
  return out;
}
export async function camerasNE() {
  const out = [];
  for (const c of await getJSON('https://netg.carsprogram.org/cameras_v1/api/cameras')) {
    const loc = c.location, route = loc.routeId || '', [mile, off] = locate(loc.latitude, loc.longitude);
    // LINE is simplified and cuts corners on I-80, so allow more room there.
    if (off > (route === 'I-80' ? 3 : /^US 77/.test(route) ? 1 : BESIDE) || c.name.includes('Trailer')) continue;
    for (const v of c.views) if (v.type === 'STILL_IMAGE' && v.imageTimestamp && /jpg$/i.test(v.url))
      out.push({ mile, label: `${route} ${c.name.replace(/^(I ?-?80|Hwy 77) /, '')}`, url: https(v.url), src: 'Nebraska DOT', group: 'ne', taken: v.imageTimestamp });
  }
  return out;
}
/** The newest photo from every Iowa plow on, or within a mile of, the route in the last two hours. */
export async function plows(now) {
  const where = ['I 80', 'I 35', 'US ', 'IA '].map(r => `ROUTE_NAME LIKE '%${r}%'`).join(' OR '), seen = new Set();
  return (await arc('AVL_Images_Past_1HR_View', false, { where, orderByFields: 'PHOTO_FILEDATE DESC' })).map(({ attributes: a }) => {
    const [mile, off] = locate(a.PHOTO_LATITUDE, a.PHOTO_LONGITUDE), url = https(a.SECURE_PHOTO_URL);
    return { mile, off, truck: url.split('/').pop().split('-')[0], label: `Snowplow on ${a.ROUTE_NAME}`, url, src: 'Iowa DOT plow', group: 'plow', taken: a.PHOTO_FILEDATE };
  }).filter(p => p.off < 1 && p.taken && now - p.taken < 2 * H).sort((a, b) => b.taken - a.taken)
    .filter(p => !seen.has(p.truck) && seen.add(p.truck)).sort(byMile);
}
/** Which 6-mile stretch of the route a photo belongs to. The TV shows one photo per stretch at a time. */
export const stretch = mile => Math.min(Math.round(LENGTH / PHOTO_EVERY) - 1, Math.floor(mile / LENGTH * Math.round(LENGTH / PHOTO_EVERY)));

// ---------- ratings ----------
const clockFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
const clock = t => { const p = Object.fromEntries(clockFmt.formatToParts(t).map(x => [x.type, +x.value])); return p.hour + p.minute / 60; };
const EMPTY = { temp: new Map(), gust: new Map(), snow: new Map(), qpf: new Map(), ice: new Map(), vis: new Map(), wx: new Map() };

export function ratePoint(fc, al, t) {
  const h = Math.floor(t / H), hits = [], hit = (r, why, p = 0) => { hits.push([r, why]); pen += p; };
  let pen = 0;
  if (!al) hit(UNKNOWN, 'alerts unavailable');
  for (const a of al || []) if (a.start <= t && t < a.end) {
    if (NOGO_ALERTS.has(a.event)) hit(NOGO, a.event); else if (CAUTION_ALERTS.has(a.event)) hit(CAUTION, a.event, 3);
  }
  if (!fc || ['temp', 'gust', 'snow', 'qpf'].some(k => !fc[k].has(h))) hit(UNKNOWN, 'forecast missing');
  fc ||= EMPTY;
  const at = (k, x = h) => fc[k].get(x) ?? 0, temp = fc.temp.get(h), vis = fc.vis.get(h), gust = at('gust'), snow = at('snow'), ice = at('ice');
  let recent = 0, since = 99, wet = 0;
  for (let i = 1; i <= 24; i++) {
    recent += at('snow', h - i);
    if (since === 99 && at('snow', h - i) >= .01) since = i;
    if (i <= 12) wet += at('qpf', h - i);
  }
  const wx = (fc.wx.get(h) || []).filter(w => w.weather), some = new Set(wx.map(w => w.weather));
  const likely = new Set(wx.filter(w => w.coverage && w.coverage !== 'slight_chance').map(w => w.weather));

  if (ice >= .01 || likely.has('freezing_rain')) hit(NOGO, 'ice accumulation');
  else if (some.has('freezing_rain') || some.has('freezing_drizzle')) hit(CAUTION, 'possible freezing rain', 6);
  if (snow >= .5) hit(NOGO, `heavy snow, ${snow.toFixed(1)} in/hr`);
  else if (snow >= .01) hit(CAUTION, `snow, about ${Math.max(snow, .1).toFixed(1)} in/hr`, 4 + snow * 10);
  else if (likely.has('snow')) hit(CAUTION, 'chance of snow', 3);
  if (vis < .25) hit(NOGO, 'visibility under ¼ mile');
  else if (vis < 1) hit(CAUTION, `visibility ${vis.toFixed(1)} mi`, 4);
  const fresh = recent + snow >= .3;
  if (fresh && gust >= 45) hit(NOGO, `blowing snow, gusts ${gust.toFixed(0)} mph`);
  else if ((fresh && gust >= 30) || some.has('blowing_snow')) hit(CAUTION, `blowing snow, gusts ${gust.toFixed(0)} mph`, 4);
  else if (gust >= 45) hit(CAUTION, `gusts ${gust.toFixed(0)} mph`, 2);
  if (temp <= 32) {
    if (fresh && since < 25) hit(CAUTION, 'leftover snow and ice possible', 4 * (25 - since) / 24);
    else if (wet >= .03) hit(CAUTION, 'wet roads could freeze', 3);
    else if (fc.pastUnknown && h - fc.pastUnknown < 18) hit(CAUTION, 'recent snowfall unknown', 3);
  }
  if (likely.has('rain')) pen += 1.5;
  pen += Math.max(0, gust - 20) / 20;
  const c = clock(t);
  if (c < 7.6 || c > 17) pen += 1.5;
  if (c < 5) pen += 2;
  hits.sort((a, b) => b[0] - a[0]);
  return [hits[0]?.[0] ?? GO, pen, hits.map(x => x[1])];
}
export function rateRoad(cond) {
  const c = (cond || '').toLowerCase();
  return /not advised|impassable|closed/.test(c) ? NOGO : /seasonal|normal|dry/.test(c) ? GO : c ? CAUTION : UNKNOWN;
}
/** Current road reports and incidents only count for departures in the next few hours. */
export function rateTrip(start, miles, fcs, als, roadList, incidentList, now) {
  const near = start - now <= NEAR_H * H, stops = [];
  let t = start;
  miles.forEach((m, i) => {
    if (i) t += (m - miles[i - 1]) / CRUISE * SLOW[stops[i - 1].rating] * H;
    let [r, p, why] = ratePoint(fcs[i], als[i], t), base = r;
    if (near) {
      const [lo, hi] = span(i, miles), here = x => lo <= x.mile && x.mile < hi;
      if (!roadList?.length) { r = Math.max(r, UNKNOWN); why = [...why, 'road reports unavailable']; }
      for (const s of (roadList || []).filter(here)) {
        const q = rateRoad(s.cond), msg = `roads: ${s.cond.toLowerCase() || 'no report'}`;
        if (q) { why = q > r ? [msg, ...why] : [...why, msg]; r = Math.max(r, q); p += 3; }
      }
      if (!incidentList) { r = Math.max(r, UNKNOWN); why = [...why, 'crash reports unavailable']; }
      base = r;
      for (const x of (incidentList || []).filter(x => here(x) && !x.opposite && !x.old)) {
        // A crash usually clears; it only stops you if you would reach it within the hour.
        const q = x.full && !(x.crash && t - now > H) ? NOGO : CAUTION;
        const msg = `${x.route} ${x.full ? 'blocked' : 'partly blocked'} right now${x.crash ? ' by a crash' : ''}, recheck before leaving`;
        if (!x.crash) base = Math.max(base, q);
        why = q >= r ? [msg, ...why] : [...why, msg]; r = Math.max(r, q); p += 3;
      }
    }
    stops.push({ t, rating: r, base, pen: p, why: [...new Set(why)] });
  });
  const w = stops.reduce((b, s, i) => s.rating > stops[b].rating || (s.rating === stops[b].rating && s.pen > stops[b].pen) ? i : b, 0);
  return { start, arrive: t, rating: stops[w].rating, base: Math.max(...stops.map(s => s.base)), worst: w, why: stops[w].why,
    pen: stops[w].pen + stops.reduce((a, s) => a + s.pen, 0) / stops.length, stops };
}
export function windows(trips) {
  const out = [];
  for (const x of trips) if (out.length && out.at(-1)[0].rating === x.rating) out.at(-1).push(x); else out.push([x]);
  return out;
}
/** Best window, then a backup at least 8 hours away. NO-GO and UNKNOWN are never recommended. */
export function recommend(trips) {
  let ok = trips.filter(x => x.rating <= CAUTION);
  const cost = x => x.pen + (x.start - trips[0].start) / (24 * H), picks = [];
  while (ok.length && picks.length < 2) {
    const b = ok.reduce((m, x) => x.base < m.base || (x.base === m.base && cost(x) < cost(m)) ? x : m);
    const same = x => x && x.rating <= CAUTION && x.base === b.base && x.pen <= b.pen + 2;
    let lo = trips.indexOf(b), hi = lo;
    while (same(trips[lo - 1])) lo--;
    while (same(trips[hi + 1])) hi++;
    picks.push({ first: trips[lo], last: trips[hi], best: b });
    ok = ok.filter(x => x.start < trips[lo].start - 8 * H || x.start > trips[hi].start + 8 * H);
  }
  return picks;
}
