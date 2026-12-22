// TV extras on top of app.js: fits the photo wall, switches views, handles remotes, slideshow and automatic refresh.
const $ = id => document.getElementById(id), all = s => [...document.querySelectorAll(s)];
const wall = $('wall'), dlg = $('viewer'), ROUTE_AND_PLOWS = 35, EVERY = 10 * 6e4, SLIDE = 6000;

// ---------- views ----------
const view = v => {
  all('main > section').forEach(s => s.hidden = s.id !== v);
  all('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v));
  $('filter').style.visibility = $('count').style.visibility = v === 'wall' ? '' : 'hidden';
  if (v === 'wall') fit();
};
all('#tabs button').forEach(b => b.onclick = () => view(b.dataset.v));

// ---------- photo wall: the grid that gives the biggest pictures without scrolling ----------
function fit() {
  if (!wall.clientWidth) return;
  const only = document.querySelector('#filter [aria-pressed=true]')?.dataset.f, route = all('#photos figure:not([hidden])'), plows = all('#plows figure');
  plows.forEach((f, i) => f.classList.toggle('extra', only === 'all' && i >= ROUTE_AND_PLOWS - route.length));
  const n = Math.max(1, route.length + plows.filter(f => !f.hidden && !f.classList.contains('extra')).length);
  let best = [0, 1, 1];
  for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c), size = Math.min(wall.clientWidth / c, wall.clientHeight / r * 16 / 9); if (size > best[0]) best = [size, c, r]; }
  // Never wider than the pictures themselves, so the road is not cropped away.
  wall.style.gridTemplate = `repeat(${best[2]}, minmax(0, 1fr)) / repeat(${best[1]}, minmax(0, ${Math.round(wall.clientHeight / best[2] * 1.95)}px))`;
}
new ResizeObserver(fit).observe(wall);
const live = () => all('#wall figure:not([hidden])');
new MutationObserver(list => {
  fit();
  // Fresh photos arrived while one is open: swap to the new copy of the same spot.
  if (dlg.open && list.some(m => m.type === 'childList' && m.target.id === 'photos')) live()[parseInt($('vnum').textContent, 10) - 1]?.querySelector('button').click();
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
