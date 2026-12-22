// TV extras on top of app.js: fits the photo wall, switches views, handles remotes, slideshow and automatic refresh.
const $ = id => document.getElementById(id), all = s => [...document.querySelectorAll(s)];
const wall = $('wall'), dlg = $('viewer'), EVERY = 10 * 6e4, SLIDE = 6000;

// ---------- views ----------
const view = v => {
  all('main > section').forEach(s => s.hidden = s.id !== v);
  all('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v));
  $('filter').style.visibility = $('count').style.visibility = v === 'wall' ? '' : 'hidden';
  if (v === 'wall') fit();
};
all('#tabs button').forEach(b => b.onclick = () => view(b.dataset.v));

// ---------- photo wall: one screen, no scrolling ----------
// There are far more cameras than fit, so each tile takes turns through the cameras in its part of the route.
const TILES = 35, TURN = 10000;
let tiles = [];
const live = () => all('#wall figure:not([hidden])');
const label = t => t.figs.forEach((f, i) => { f.classList.toggle('extra', i !== t.at); f.dataset.n = t.figs.length > 1 ? `${i + 1}/${t.figs.length}` : ''; });
const split = (list, n) => { n = Math.min(n, list.length); return Array.from({ length: n }, (_, i) => list.slice(Math.floor(i * list.length / n), Math.floor((i + 1) * list.length / n))); };
function deal() {
  const only = document.querySelector('#filter [aria-pressed=true]')?.dataset.f, figs = live(), was = new Set(tiles.map(t => t.figs[t.at]));
  let groups;
  if (only === 'all') {
    const road = new Map(), plows = figs.filter(f => f.closest('#plows'));
    figs.filter(f => !f.closest('#plows')).forEach(f => road.set(f.dataset.stretch, [...(road.get(f.dataset.stretch) || []), f]));
    groups = [...road.values(), ...split(plows, Math.max(1, TILES - road.size))];
  } else groups = split(figs, TILES);
  tiles = groups.map(g => {
    const kept = g.findIndex(f => was.has(f)), mid = Math.floor(g.length / 2), fresh = [...g.keys()].filter(i => !g[i].querySelector('.stale')).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    return { figs: g, at: kept >= 0 ? kept : fresh[0] ?? mid };
  });
  tiles.forEach(label);
  fit();
}
/** Move one tile on, once its next picture has arrived. A tile someone is pointing at stays put. */
async function turn(t) {
  if (t.figs.length < 2 || t.figs[t.at].matches(':hover, :focus-within')) return;
  const next = (t.at + 1) % t.figs.length, im = t.figs[next].querySelector('img');
  im.loading = 'eager';
  try { await im.decode(); } catch { return; }
  if (tiles.includes(t)) { t.at = next; label(t); }
}
let beat = 0;
setInterval(() => { if (!document.hidden && !dlg.open && !wall.hidden && tiles.length) turn(tiles[beat++ * 13 % tiles.length]); }, TURN / TILES);
/** The grid that gives the biggest pictures. */
function fit() {
  if (!wall.clientWidth) return;
  const n = Math.max(1, tiles.length);
  let best = [0, 1, 1];
  for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c), size = Math.min(wall.clientWidth / c, wall.clientHeight / r * 16 / 9); if (size > best[0]) best = [size, c, r]; }
  // Never wider than the pictures themselves, so the road is not cropped away.
  wall.style.gridTemplate = `repeat(${best[2]}, minmax(0, 1fr)) / repeat(${best[1]}, minmax(0, ${Math.round(wall.clientHeight / best[2] * 1.95)}px))`;
}
new ResizeObserver(fit).observe(wall);
new MutationObserver(list => {
  if (!list.some(m => m.type === 'attributes' || m.target.id === 'photos' || m.target.id === 'plows')) return;
  deal();
  // Fresh photos arrived while one is open: swap to the new copy of the same spot.
  if (dlg.open && list.some(m => m.addedNodes.length && m.target.id === 'photos')) live()[parseInt($('vnum').textContent, 10) - 1]?.querySelector('button').click();
}).observe(wall, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });

// ---------- slideshow ----------
let timer = null;
const play = on => { clearInterval(timer); timer = on ? setInterval(() => $('vnext').click(), SLIDE) : null; $('vplay').textContent = on ? 'Pause' : 'Play'; };
$('vplay').onclick = () => play(!timer);
$('play').onclick = () => { live()[0]?.querySelector('button').click(); play(true); $('vplay').focus(); };
// The remote's Back button closes the photo instead of leaving the page.
new MutationObserver(() => {
  if (dlg.open) history.pushState({ photo: 1 }, '');
  else { play(false); if (history.state?.photo) history.back(); }
}).observe(dlg, { attributes: true, attributeFilter: ['open'] });
addEventListener('popstate', () => { if (dlg.open) dlg.close(); });

// ---------- arrow keys move to the nearest control in that direction ----------
addEventListener('keydown', e => {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d || (dlg.open && d[0])) return;
  const from = document.activeElement, spots = [...(dlg.open ? dlg : document).querySelectorAll('button, select, summary')].filter(b => b !== from && !b.disabled && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden');
  e.preventDefault();
  if (from === document.body) return document.querySelector('#tabs button').focus();
  const mid = r => [r.left + r.width / 2, r.top + r.height / 2], a = from.getBoundingClientRect(), [x, y] = mid(a);
  let best = null, low = Infinity;
  for (const b of spots) {
    const r = b.getBoundingClientRect(), [bx, by] = mid(r), ahead = d[0] ? (bx - x) * d[0] : (by - y) * d[1];
    const aside = d[0] ? Math.max(0, r.top - y, y - r.bottom) : Math.max(0, r.left - x, x - r.right), cost = ahead + aside * 3;
    if (ahead > 2 && (d[0] ? r.top < a.bottom && r.bottom > a.top : r.top >= a.bottom - 2 || r.bottom <= a.top + 2) && cost < low) { low = cost; best = b; }
  }
  best?.focus();
});

// ---------- keep it current and awake ----------
let last = Date.now();
all('.refresh').forEach(b => b.addEventListener('click', () => last = Date.now()));
const tick = () => { if (!document.hidden && Date.now() - last > EVERY) document.querySelector('.refresh').click(); };
setInterval(tick, 30000);
const awake = async () => { try { if (!document.hidden) await navigator.wakeLock?.request('screen'); } catch { /* not allowed on this device */ } };
document.addEventListener('visibilitychange', () => { tick(); awake(); });
addEventListener('click', awake, { once: true });
awake();
