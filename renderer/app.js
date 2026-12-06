/* global Plotly, tracker */
'use strict';

// ---------- Palette (validated for the dark card surface #17161f) ----------
const SLOTS = ['#9887ef', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#338ced', '#eb6263'];
const OTHER = '#6b6878';
const HEAT = [[0, '#1c1a28'], [0.2, '#2f2852'], [0.4, '#43378a'], [0.6, '#5b49c0'], [0.8, '#7a68e6'], [1, '#c9bffa']];
const INK = '#efefef', INK2 = '#9c9c9c', GRID = '#2a2833', AXIS = '#474747';

// ---------- State ----------
const S = {
  app: null,
  filters: { days: 30, computer: '', project: '', model: '' },
  metric: 'sessions',
  apiMetric: 'cost',
  open: new Set(),
  busy: false,
  viewBy: localStorage.getItem('viewBy') === 'project' ? 'project' : 'computer',
};

// ---------- Helpers ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-US');
const int = n => nf.format(Math.round(n || 0));
const compact = n => {
  n = n || 0;
  if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return int(n);
};
const usd = n => '$' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Claude Code only writes a cost estimate when a session closes; show a dash when none exists.
const usdOrDash = (list, f) => list.some(x => f(x) != null) ? usd(sum(list, f)) : '—';
const hours = min => (min || 0) / 60;
const hrs = min => { const h = hours(min); return h >= 10 ? int(h) + ' h' : h.toFixed(1) + ' h'; };
const dayKey = d => new Date(d).toLocaleDateString('en-CA'); // local YYYY-MM-DD
const projKey = s => (s.project || '').toLowerCase();
const fmtDate = d => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtDay = k => new Date(k + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);
function groupBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}
function toast(html, isError = false, ms = 6000) {
  const t = $('toast');
  t.innerHTML = html;
  t.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

// ---------- Colors that follow the entity ----------
function colorMap(names) {
  const m = new Map();
  names.forEach((n, i) => m.set(n, i < SLOTS.length - 1 ? SLOTS[i] : OTHER));
  return m;
}
let computerColors = new Map(), projectColors = new Map(), modelColors = new Map(), keyColors = new Map();
const projectNames = new Map(); // project key -> display name
function userColors() {
  S.app.data.colors = S.app.data.colors || { computers: {}, projects: {} };
  return S.app.data.colors;
}
function assignColors() {
  const all = S.app.data.sessions;
  const custom = userColors();
  // Defaults rank by all-time session count, so filtering never repaints anyone. Custom picks override.
  const byComp = [...groupBy(all, s => s.computer).entries()].sort((a, b) => b[1].length - a[1].length).map(e => e[0]);
  computerColors = colorMap(byComp);
  for (const [k, v] of Object.entries(custom.computers)) computerColors.set(k, v);
  const byProj = [...groupBy(all, projKey).entries()].sort((a, b) => b[1].length - a[1].length);
  for (const [k, g] of byProj) if (!projectNames.has(k)) projectNames.set(k, g[0].project);
  projectColors = colorMap(byProj.map(e => e[0]));
  for (const [k, v] of Object.entries(custom.projects)) projectColors.set(k, v);
  const models = [...groupBy(all, s => s.model || 'unknown').entries()].sort((a, b) => sum(b[1], s => s.tokens.total) - sum(a[1], s => s.tokens.total)).map(e => e[0]);
  modelColors = colorMap(models);
  const api = S.app.data.api;
  if (api) {
    const keys = [...groupBy(api.cost, r => r.keyId || '').entries()].sort((a, b) => sum(b[1], r => r.usd) - sum(a[1], r => r.usd)).map(e => e[0]);
    keyColors = colorMap(keys);
  }
}
const keyName = id => { const api = S.app.data.api; return id ? (api.keyNames[id] || id) : 'No API key (Console or Claude login)'; };

// The "View by" dimension: computer or project.
const DIM = {
  computer: { key: s => s.computer, label: k => k, color: k => computerColors.get(k) || OTHER, filter: 'computer', noun: 'computer' },
  project: { key: projKey, label: k => projectNames.get(k) || k, color: k => projectColors.get(k) || OTHER, filter: 'project', noun: 'project' },
};
const dim = () => DIM[S.viewBy];
const OTHER_KEY = '__other__';
// Top 7 groups keep their own color; the rest fold into "Other" (more hues stop being readable).
function topKeys(sessions, d, n = 7) {
  return [...groupBy(sessions, d.key).entries()].sort((a, b) => b[1].length - a[1].length).slice(0, n).map(e => e[0]);
}
function foldKey(d, keep) {
  return s => (keep.includes(d.key(s)) ? d.key(s) : OTHER_KEY);
}
const labelOf = (d, k) => (k === OTHER_KEY ? 'Other' : d.label(k));
const colorOf = (d, k) => (k === OTHER_KEY ? OTHER : d.color(k));

// ---------- Filtering ----------
function inRange(s, days, offset = 0) {
  if (!days) return offset === 0;
  const end = Date.now() - offset * days * 86400000;
  const t = Date.parse(s.end);
  return t <= end && t > end - days * 86400000;
}
function filtered(offset = 0) {
  const f = S.filters;
  return S.app.data.sessions.filter(s => inRange(s, f.days, offset)
    && (!f.computer || s.computer === f.computer)
    && (!f.project || projKey(s) === f.project)
    && (!f.model || (s.model || 'unknown') === f.model));
}
function dayRange(sessions) {
  const days = S.filters.days;
  const end = new Date(); end.setHours(12, 0, 0, 0);
  let start;
  if (days) start = new Date(end.getTime() - (days - 1) * 86400000);
  else {
    const first = sessions.length ? Math.min(...sessions.map(s => Date.parse(s.start))) : Date.now();
    start = new Date(first); start.setHours(12, 0, 0, 0);
  }
  const out = [];
  for (let t = start.getTime(); t <= end.getTime(); t += 86400000) out.push(dayKey(t));
  return out;
}
function apiRows(kind) {
  const api = S.app.data.api;
  if (!api) return [];
  const days = S.filters.days;
  const since = days ? dayKey(Date.now() - (days - 1) * 86400000) : '0000';
  return api[kind].filter(r => r.date >= since && (!S.filters.model || r.model === S.filters.model));
}

// ---------- Plotly shared look ----------
const baseLayout = extra => Object.assign({
  paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
  font: { family: 'system-ui, -apple-system, Segoe UI, sans-serif', color: INK2, size: 12 },
  margin: { l: 48, r: 12, t: 10, b: 36 },
  hoverlabel: { bgcolor: '#24222f', bordercolor: '#3a3748', font: { color: INK, size: 12.5 }, align: 'left' },
  xaxis: { gridcolor: 'rgba(0,0,0,0)', linecolor: AXIS, tickcolor: AXIS, zeroline: false, fixedrange: true },
  yaxis: { gridcolor: GRID, zeroline: false, linecolor: 'rgba(0,0,0,0)', fixedrange: true, rangemode: 'tozero' },
  showlegend: false,
  hovermode: 'closest',
}, extra);
const CONFIG = { displayModeBar: false, responsive: true };
function plot(id, data, layout) {
  const el = $(id);
  if (!el) return null;
  Plotly.react(el, data, baseLayout(layout), CONFIG);
  return el;
}
function legendBelow() {
  return { showlegend: true, legend: { orientation: 'h', x: 0, y: -0.18, traceorder: 'normal', font: { color: INK2 }, itemclick: false, itemdoubleclick: false } };
}

// ---------- Rendering ----------
function render() {
  const app = S.app;
  const cfg = app.config;
  $('account-chip').textContent = cfg.trackedAccount ? cfg.trackedAccount.email || 'Tracked account' : 'Not set up';
  const latest = app.data.computers.map(c => c.updatedAt).sort().pop();
  $('last-updated').textContent = latest ? 'Last update ' + fmtDate(latest) : '';
  assignColors();
  renderFilters();

  const sessions = filtered();
  const dash = $('dash');
  if (!app.data.sessions.length && !app.data.api) {
    dash.innerHTML = `<div class="card empty"><h2>No data yet</h2><p class="muted">Press <b>Update</b> to read the last 30 days of Claude Code on this computer.<br>Then press Update on your other computers too. They all write to the same synced folder.</p></div>`;
    return;
  }
  dash.innerHTML = skeleton(!!app.data.api);
  renderHero(sessions);
  renderActivity(sessions);
  renderShare(sessions);
  renderHeatmap(sessions);
  renderStacked(sessions);
  renderProjects(sessions);
  renderViolin(sessions);
  renderModels(sessions);
  renderTable(sessions);
  if (app.data.api) renderApi();
  wireCardControls();
}

function skeleton(hasApi) {
  return `
  <div class="grid g-hero">
    <div class="card hero" id="hero"></div>
    <div class="tiles" id="tiles"></div>
  </div>
  <div class="grid g-2-1">
    <div class="card"><div class="card-head"><h2>Activity over time</h2><span class="sub" id="activity-sub"></span>
      <div class="seg" id="metric"><button data-m="sessions">Sessions</button><button data-m="hours">Active hours</button><button data-m="tokens">Tokens</button></div></div>
      <div class="chart" id="c-activity"></div></div>
    <div class="card"><div class="card-head"><h2>Work by ${dim().noun}</h2><span class="sub">click a slice to filter</span></div><div class="chart" id="c-share"></div></div>
  </div>
  <div class="grid g-1-1">
    <div class="card"><div class="card-head"><h2>Activity by time</h2><span class="sub">sessions started, your local time</span></div><div class="chart" id="c-heat"></div></div>
    <div class="card"><div class="card-head"><h2>Sessions per day by ${dim().noun}</h2></div><div class="chart" id="c-stacked"></div></div>
  </div>
  <div class="grid g-2-1">
    <div class="card"><div class="card-head"><h2>Top projects</h2><span class="sub">active hours${S.viewBy === 'computer' ? ', split by computer' : ''}, click a bar to filter</span></div><div class="chart tall" id="c-projects"></div></div>
    <div class="card"><div class="card-head"><h2>Tokens by model</h2><span class="sub">Claude Code</span></div><div class="chart tall" id="c-models"></div></div>
  </div>
  <div class="card"><div class="card-head"><h2>Session length by ${dim().noun}</h2><span class="sub">each dot is one session, active minutes</span></div><div class="chart tall" id="c-violin"></div></div>
  ${hasApi ? `
  <div class="section-title">Claude API</div>
  <div class="grid g-2-1">
    <div class="card"><div class="card-head"><h2>API use per day</h2><span class="sub" id="api-sub"></span>
      <div class="seg" id="api-metric"><button data-m="cost">Cost</button><button data-m="tokens">Tokens</button></div></div><div class="chart" id="c-api-day"></div></div>
    <div class="card"><div class="card-head"><h2>API cost by model</h2></div><div class="chart" id="c-api-model"></div></div>
  </div>
  <div class="grid g-1-1">
    <div class="card"><div class="card-head"><h2>API cost by app</h2><span class="sub">one API key per app</span></div><div class="chart" id="c-api-app"></div></div>
    <div class="card"><div class="card-head"><h2>API keys</h2></div><div class="table-wrap" id="t-api"></div></div>
  </div>` : ''}
  <div class="section-title">Projects</div>
  <div class="card"><div class="table-wrap" id="t-projects"></div></div>`;
}

function renderFilters() {
  const all = S.app.data.sessions;
  const f = S.filters;
  document.querySelectorAll('#range button').forEach(b => b.classList.toggle('on', Number(b.dataset.days) === f.days));
  document.querySelectorAll('#viewby button').forEach(b => b.classList.toggle('on', b.dataset.v === S.viewBy));
  const fill =(id, label, items, value) => {
    const el = $(id);
    el.innerHTML = `<option value="">${label}</option>` + items.map(([v, t]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(t)}</option>`).join('');
    el.classList.toggle('active', !!value);
  };
  fill('f-computer', 'All computers', [...new Set(all.map(s => s.computer))].sort().map(c => [c, c]), f.computer);
  const projects = new Map();
  for (const s of all) if (!projects.has(projKey(s))) projects.set(projKey(s), s.project);
  fill('f-project', 'All projects', [...projects.entries()].sort((a, b) => a[1].localeCompare(b[1])), f.project);
  const models = new Set(all.map(s => s.model || 'unknown'));
  if (S.app.data.api) for (const r of S.app.data.api.cost) if (r.model) models.add(r.model);
  fill('f-model', 'All models', [...models].sort().map(m => [m, m]), f.model);
  const any = f.computer || f.project || f.model;
  $('btn-clear').classList.toggle('hidden', !any);
  const n = filtered().length;
  $('filter-summary').textContent = `${int(n)} session${n === 1 ? '' : 's'} in view`;
}

function delta(cur, prev) {
  if (!S.filters.days || !prev) return '';
  const p = (cur - prev) / prev * 100;
  if (!isFinite(p)) return '';
  const cls = p >= 0 ? 'up' : 'down';
  return `<span class="delta ${cls}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p).toFixed(0)}%</span> vs previous ${S.filters.days} days`;
}

function renderHero(sessions) {
  const prev = filtered(1);
  const min = sum(sessions, s => s.activeMinutes);
  const label = S.filters.days ? `Last ${S.filters.days} days` : 'All recorded time';
  const comps = new Set(sessions.map(s => s.computer)).size;
  const projs = new Set(sessions.map(projKey)).size;
  $('hero').innerHTML = `
    <div><h1>${label} · active time with Claude Code</h1>
    <div class="big">${hours(min).toFixed(1)}<small>hours</small></div>
    <div class="line">${delta(min, sum(prev, s => s.activeMinutes)) || '&nbsp;'}</div></div>
    <div class="line">${int(sessions.length)} sessions across ${projs} project${projs === 1 ? '' : 's'} on ${comps} computer${comps === 1 ? '' : 's'}</div>`;

  const days = dayRange(sessions);
  const daily = f => { const m = groupBy(sessions, s => dayKey(s.end)); return days.map(d => sum(m.get(d) || [], f)); };
  const apiCost = sum(apiRows('cost'), r => r.usd);
  const tiles = [
    { id: 'sessions', label: 'Sessions', value: int(sessions.length), foot: delta(sessions.length, prev.length), spark: daily(() => 1) },
    { id: 'prompts', label: 'Prompts sent', value: int(sum(sessions, s => s.prompts)), foot: delta(sum(sessions, s => s.prompts), sum(prev, s => s.prompts)), spark: daily(s => s.prompts) },
    { id: 'tokens', label: 'Claude Code tokens', value: compact(sum(sessions, s => s.tokens.total)), foot: delta(sum(sessions, s => s.tokens.total), sum(prev, s => s.tokens.total)), spark: daily(s => s.tokens.total) },
    { id: 'value', label: 'Claude Code value', info: 'What these sessions would cost at API prices, as estimated by Claude Code. Pro and Max plans are not billed this amount.', value: usd(sum(sessions, s => s.costUSD)), foot: delta(sum(sessions, s => s.costUSD), sum(prev, s => s.costUSD)), spark: daily(s => s.costUSD) },
    { id: 'lines', label: 'Lines of code changed', value: compact(sum(sessions, s => (s.linesAdded || 0) + (s.linesRemoved || 0))), foot: `+${compact(sum(sessions, s => s.linesAdded))} / −${compact(sum(sessions, s => s.linesRemoved))}`, spark: daily(s => (s.linesAdded || 0) + (s.linesRemoved || 0)) },
    S.app.data.api
      ? { id: 'api', label: 'API cost', info: 'Billed API usage across all keys, from the Admin API. Can lag up to 24 hours.', value: usd(apiCost), foot: `${compact(sum(apiRows('usage'), r => r.requests))} requests` }
      : { id: 'api', label: 'API cost', value: '—', foot: 'Add an Admin API key in Settings' },
  ];
  $('tiles').innerHTML = tiles.map(t => `
    <div class="card tile"><div class="label">${t.label}${t.info ? ` <span class="info" title="${esc(t.info)}">i</span>` : ''}</div>
    <div class="value">${t.value}</div><div class="foot">${t.foot || '&nbsp;'}</div>
    ${t.spark ? `<div class="spark" id="spark-${t.id}"></div>` : ''}</div>`).join('');
  for (const t of tiles) {
    if (!t.spark) continue;
    Plotly.react($('spark-' + t.id), [{ x: days, y: t.spark, type: 'scatter', mode: 'lines', line: { color: SLOTS[0], width: 2, shape: 'spline', smoothing: 0.8 }, fill: 'tozeroy', fillcolor: 'rgba(152,135,239,0.12)', hoverinfo: 'skip' }],
      { paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', margin: { l: 0, r: 0, t: 2, b: 2 }, xaxis: { visible: false, fixedrange: true }, yaxis: { visible: false, fixedrange: true, rangemode: 'tozero' }, showlegend: false },
      { displayModeBar: false, staticPlot: true, responsive: true });
  }
}

function renderActivity(sessions) {
  const days = dayRange(sessions);
  const m = groupBy(sessions, s => dayKey(s.end));
  const pick = { sessions: g => g.length, hours: g => hours(sum(g, s => s.activeMinutes)), tokens: g => sum(g, s => s.tokens.total) }[S.metric];
  const y = days.map(d => pick(m.get(d) || []));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const custom = days.map(d => { const g = m.get(d) || []; return [plural(g.length, 'session'), hours(sum(g, s => s.activeMinutes)).toFixed(1), compact(sum(g, s => s.tokens.total)), plural(new Set(g.map(projKey)).size, 'project')]; });
  document.querySelectorAll('#metric button').forEach(b => b.classList.toggle('on', b.dataset.m === S.metric));
  const avg = y.reduce((a, b) => a + b, 0) / (y.length || 1);
  $('activity-sub').textContent = `average ${S.metric === 'tokens' ? compact(avg) : avg.toFixed(1)} ${S.metric === 'hours' ? 'hours' : S.metric} a day`;
  plot('c-activity', [{
    x: days.map(fmtDay), y, customdata: custom, type: 'scatter', mode: 'lines+markers',
    line: { color: SLOTS[0], width: 2, shape: 'spline', smoothing: 0.4 },
    marker: { size: 8, color: SLOTS[0], line: { color: '#17161f', width: 2 }, opacity: y.map(v => v ? 1 : 0) },
    fill: 'tozeroy', fillcolor: 'rgba(152,135,239,0.10)',
    hovertemplate: '<b>%{x}</b><br>%{customdata[0]} · %{customdata[1]} h active<br>%{customdata[2]} tokens · %{customdata[3]}<extra></extra>',
  }], { hovermode: 'x', xaxis: { ...baseLayout().xaxis, nticks: 10, showspikes: true, spikemode: 'across', spikecolor: AXIS, spikethickness: 1, spikedash: 'solid' }, yaxis: { ...baseLayout().yaxis, tickformat: S.metric === 'tokens' ? '.2s' : '' } });
}

function donut(id, labels, values, colors, centerTop, centerBottom, hover, onClick, keys) {
  const el = plot(id, [{
    type: 'pie', hole: 0.68, labels, values, sort: false, direction: 'clockwise',
    marker: { colors, line: { color: '#17161f', width: 2 } },
    textinfo: 'none', hovertemplate: hover, customdata: keys || labels,
  }], {
    margin: { l: 10, r: 10, t: 10, b: 10 }, ...legendBelow(), legend: { orientation: 'h', x: 0.5, xanchor: 'center', y: -0.05, font: { color: INK2 } },
    annotations: [{ text: `<b style="font-size:26px;color:${INK}">${centerTop}</b><br><span style="color:${INK2}">${centerBottom}</span>`, showarrow: false, x: 0.5, y: 0.5, xref: 'paper', yref: 'paper', font: { size: 13 } }],
  });
  if (el && onClick) {
    el.removeAllListeners?.('plotly_click');
    el.on('plotly_click', e => { const c = e.points[0].customdata; onClick(Array.isArray(c) ? c[0] : c); });
  }
}

function topWithOther(entries, n = 6) {
  const sorted = [...entries].sort((a, b) => b[1] - a[1]);
  if (sorted.length <= n + 1) return sorted;
  const head = sorted.slice(0, n);
  head.push(['Other', sorted.slice(n).reduce((a, e) => a + e[1], 0)]);
  return head;
}

function renderShare(sessions) {
  const d = dim();
  const keep = topKeys(sessions, d);
  const groups = [...groupBy(sessions, foldKey(d, keep)).entries()].sort((a, b) => (a[0] === OTHER_KEY) - (b[0] === OTHER_KEY) || b[1].length - a[1].length);
  donut('c-share', groups.map(([k]) => labelOf(d, k)), groups.map(([, g]) => g.length), groups.map(([k]) => colorOf(d, k)),
    int(sessions.length), 'sessions', '<b>%{label}</b><br>%{value} sessions · %{percent}<extra></extra>',
    k => { if (k !== OTHER_KEY) toggleFilter(d.filter, k); }, groups.map(([k]) => k));
}

function toggleFilter(name, value) {
  setFilter(name, S.filters[name] === value ? '' : value);
}

function renderHeatmap(sessions) {
  const daysOfWeek = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const z = daysOfWeek.map(() => Array(24).fill(0));
  for (const s of sessions) { const d = new Date(s.start); z[(d.getDay() + 6) % 7][d.getHours()]++; }
  const hourLabel = h => (h % 12 || 12) + (h < 12 ? ' am' : ' pm');
  plot('c-heat', [{
    type: 'heatmap', z, x: [...Array(24).keys()].map(hourLabel), y: daysOfWeek, colorscale: HEAT, xgap: 3, ygap: 3,
    hovertemplate: '<b>%{y} %{x}</b><br>%{z} sessions started<extra></extra>',
    colorbar: { thickness: 8, len: 0.8, outlinewidth: 0, tickfont: { color: INK2 }, tickformat: 'd', dtick: Math.max(1, Math.ceil(Math.max(...z.flat()) / 4)), title: { text: '' } },
  }], { margin: { l: 44, r: 10, t: 6, b: 40 }, xaxis: { ...baseLayout().xaxis, linecolor: 'rgba(0,0,0,0)', tickangle: 0, nticks: 8 }, yaxis: { ...baseLayout().yaxis, autorange: 'reversed', gridcolor: 'rgba(0,0,0,0)', rangemode: 'normal' } });
}

function renderStacked(sessions) {
  const days = dayRange(sessions);
  const d = dim();
  const keep = topKeys(sessions, d);
  const groups = [...groupBy(sessions, foldKey(d, keep)).entries()].sort((a, b) => (a[0] === OTHER_KEY) - (b[0] === OTHER_KEY) || b[1].length - a[1].length);
  const traces = groups.map(([k, g]) => {
    const m = groupBy(g, s => dayKey(s.end));
    const name = labelOf(d, k);
    return {
      type: 'bar', name, x: days.map(fmtDay), y: days.map(day => (m.get(day) || []).length),
      marker: { color: colorOf(d, k), line: { color: '#17161f', width: 1 } },
      hovertemplate: `<b>${esc(name)}</b><br>%{x}: %{y} sessions<extra></extra>`,
    };
  });
  plot('c-stacked', traces, { barmode: 'stack', bargap: 0.35, ...legendBelow(), margin: { l: 40, r: 10, t: 10, b: 60 }, xaxis: { ...baseLayout().xaxis, nticks: 10 } });
}

function projectStats(sessions) {
  return [...groupBy(sessions, projKey).entries()].map(([key, g]) => ({
    key, name: g[0].project, sessions: g,
    minutes: sum(g, s => s.activeMinutes), tokens: sum(g, s => s.tokens.total), prompts: sum(g, s => s.prompts),
    cost: sum(g, s => s.costUSD), computers: [...new Set(g.map(s => s.computer))],
    paths: [...new Set(g.map(s => s.cwd))], last: g.map(s => s.end).sort().pop(),
  })).sort((a, b) => b.minutes - a.minutes || b.sessions.length - a.sessions.length);
}

function renderProjects(sessions) {
  const top = projectStats(sessions).slice(0, 10).reverse();
  const names = top.map(p => p.name);
  const layout = {
    margin: { l: 150, r: 20, t: 6, b: 36 }, bargap: 0.35,
    xaxis: { ...baseLayout().xaxis, gridcolor: GRID, title: { text: 'hours', font: { size: 11 } } },
    yaxis: { ...baseLayout().yaxis, gridcolor: 'rgba(0,0,0,0)', automargin: true, rangemode: 'normal', categoryorder: 'array', categoryarray: names },
  };
  let traces;
  if (S.viewBy === 'project') {
    // One bar per project, in that project's color.
    traces = [{
      type: 'bar', orientation: 'h', y: names, x: top.map(p => hours(p.minutes)),
      customdata: top.map(p => [p.key, p.sessions.length, compact(p.tokens), p.computers.join(', ')]),
      marker: { color: top.map(p => projectColors.get(p.key) || OTHER) },
      hovertemplate: '<b>%{y}</b><br>%{x:.1f} h active · %{customdata[1]} sessions<br>%{customdata[2]} tokens<br>on %{customdata[3]}<extra></extra>',
    }];
  } else {
    // Each project bar split into computer segments.
    const d = DIM.computer;
    const keep = topKeys(sessions, d);
    const fk = foldKey(d, keep);
    const comps = [...new Set(top.flatMap(p => p.sessions.map(fk)))].sort((a, b) => (a === OTHER_KEY) - (b === OTHER_KEY) || keep.indexOf(a) - keep.indexOf(b));
    traces = comps.map(c => ({
      type: 'bar', orientation: 'h', name: labelOf(d, c), y: names,
      x: top.map(p => hours(sum(p.sessions.filter(s => fk(s) === c), s => s.activeMinutes))),
      customdata: top.map(p => { const g = p.sessions.filter(s => fk(s) === c); return [p.key, g.length, compact(sum(g, s => s.tokens.total))]; }),
      marker: { color: colorOf(d, c), line: { color: '#17161f', width: 1 } },
      hovertemplate: `<b>%{y}</b> on ${esc(labelOf(d, c))}<br>%{x:.1f} h active · %{customdata[1]} sessions<br>%{customdata[2]} tokens<extra></extra>`,
    }));
    Object.assign(layout, { barmode: 'stack', ...legendBelow(), margin: { l: 150, r: 20, t: 6, b: 70 } });
    layout.legend.y = -0.2;
  }
  const el = plot('c-projects', traces, layout);
  if (el) { el.removeAllListeners?.('plotly_click'); el.on('plotly_click', e => toggleFilter('project', e.points[0].customdata[0])); }
}

const withAlpha = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

function renderViolin(sessions) {
  const d = dim();
  const groups = [...groupBy(sessions, d.key).entries()].filter(([, g]) => g.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
  const el = $('c-violin');
  if (!groups.length) { el.innerHTML = `<div class="empty muted">Needs at least two sessions in one ${d.noun}.</div>`; return; }
  plot('c-violin', groups.map(([k, g]) => {
    const name = d.label(k), color = d.color(k);
    return {
      type: 'violin', name, y: g.map(s => s.activeMinutes), x: g.map(() => name),
      text: g.map(s => `${esc(s.title)}<br>${fmtDate(s.start)} · ${esc(S.viewBy === 'project' ? s.computer : s.project)}`),
      box: { visible: true, width: 0.12, fillcolor: '#17161f', line: { color: INK2 } },
      meanline: { visible: true, color: INK },
      points: 'all', pointpos: 0, jitter: 0.35, spanmode: 'hard',
      marker: { size: 6, color: INK, opacity: 0.55 },
      line: { color, width: 2 }, fillcolor: withAlpha(color, 0.22),
      hoveron: 'points+kde',
      hovertemplate: '<b>%{x}</b><br>%{y:.0f} active minutes<br>%{text}<extra></extra>',
    };
  }), { margin: { l: 50, r: 10, t: 10, b: 40 }, violingap: 0.25, yaxis: { ...baseLayout().yaxis, title: { text: 'active minutes', font: { size: 11 } } } });
}

function renderModels(sessions) {
  const entries = topWithOther([...groupBy(sessions, s => s.model || 'unknown').entries()].map(([k, g]) => [k, sum(g, s => s.tokens.total)]));
  donut('c-models', entries.map(e => e[0]), entries.map(e => e[1]), entries.map(e => modelColors.get(e[0]) || OTHER),
    compact(sum(sessions, s => s.tokens.total)), 'tokens', '<b>%{label}</b><br>%{value:.3s} tokens · %{percent}<extra></extra>',
    label => { if (label !== 'Other') setFilter('model', S.filters.model === label ? '' : label); });
}

function renderTable(sessions) {
  const projs = projectStats(sessions);
  if (!projs.length) { $('t-projects').innerHTML = '<div class="empty muted">No sessions match these filters.</div>'; return; }
  const rows = projs.map((p, i) => {
    const open = S.open.has(p.key);
    const head = `<tr class="proj${open ? ' open' : ''}" data-key="${esc(p.key)}">
      <td>${i + 1}</td>
      <td><div class="proj-name"><span class="caret">▶</span><span class="dot" style="background:${projectColors.get(p.key) || OTHER}"></span>${esc(p.name)}</div><div class="proj-path">${p.paths.map(esc).join('<br>')}</div></td>
      <td>${p.computers.map(c => `<span class="pill"><span class="dot" style="background:${computerColors.get(c) || OTHER}"></span>${esc(c)}</span>`).join('')}</td>
      <td class="num">${p.sessions.length}</td><td class="num">${hrs(p.minutes)}</td><td class="num">${int(p.prompts)}</td>
      <td class="num">${compact(p.tokens)}</td><td class="num">${usdOrDash(p.sessions, s => s.costUSD)}</td><td class="num">${fmtDate(p.last)}</td></tr>`;
    if (!open) return head;
    const list = [...p.sessions].sort((a, b) => b.start.localeCompare(a.start)).map(s => `
      <div class="session">
        <div class="meta">${fmtDate(s.start)}<br><span class="dot" style="background:${computerColors.get(s.computer) || OTHER}"></span>${esc(s.computer)}</div>
        <div><div class="title">${esc(s.title)}</div><div class="prompt">${esc(s.firstPrompt)}</div></div>
        <div class="meta">${s.activeMinutes.toFixed(0)} min active · ${s.prompts} prompts<br>${compact(s.tokens.total)} tokens · ${s.costUSD == null ? 'value pending' : usd(s.costUSD)}<br>
          ${s.model ? esc(s.model) : ''}${s.gitBranch ? ' · branch ' + esc(s.gitBranch) : ''}<br><span class="muted">${esc(s.cwd)}</span></div>
      </div>`).join('');
    return head + `<tr class="sessions-row"><td colspan="9">${list}</td></tr>`;
  }).join('');
  $('t-projects').innerHTML = `<table><thead><tr><th>#</th><th>Project</th><th>Computers</th><th class="num">Sessions</th><th class="num">Active</th><th class="num">Prompts</th><th class="num">Tokens</th><th class="num">Value</th><th class="num">Last active</th></tr></thead><tbody>${rows}</tbody></table>`;
  $('t-projects').querySelectorAll('tr.proj').forEach(tr => tr.addEventListener('click', () => {
    const k = tr.dataset.key;
    S.open.has(k) ? S.open.delete(k) : S.open.add(k);
    renderTable(filtered());
  }));
}

function renderApi() {
  const api = S.app.data.api;
  const cost = apiRows('cost'), usage = apiRows('usage');
  const days = (() => { const n = S.filters.days || 30; const out = []; for (let i = n - 1; i >= 0; i--) out.push(dayKey(Date.now() - i * 86400000)); return out; })();
  $('api-sub').textContent = api.dataRefreshedAt ? 'data up to ' + fmtDate(api.dataRefreshedAt) : '';
  document.querySelectorAll('#api-metric button').forEach(b => b.classList.toggle('on', b.dataset.m === S.apiMetric));

  const rows = S.apiMetric === 'cost' ? cost : usage;
  const val = S.apiMetric === 'cost' ? r => r.usd : r => r.total;
  const byKey = [...groupBy(rows, r => r.keyId || '').entries()].sort((a, b) => sum(b[1], val) - sum(a[1], val));
  plot('c-api-day', byKey.map(([k, g]) => {
    const m = groupBy(g, r => r.date);
    return {
      type: 'scatter', mode: 'lines+markers', name: keyName(k), x: days.map(fmtDay), y: days.map(d => sum(m.get(d) || [], val)),
      line: { color: keyColors.get(k) || OTHER, width: 2, shape: 'spline', smoothing: 0.6 }, marker: { size: 8, line: { color: '#17161f', width: 2 } },
      hovertemplate: `<b>${esc(keyName(k))}</b><br>%{x}: ${S.apiMetric === 'cost' ? '$%{y:.2f}' : '%{y:.3s} tokens'}<extra></extra>`,
    };
  }), { ...legendBelow(), margin: { l: 50, r: 10, t: 10, b: 60 }, hovermode: 'closest', xaxis: { ...baseLayout().xaxis, nticks: 10 }, yaxis: { ...baseLayout().yaxis, tickprefix: S.apiMetric === 'cost' ? '$' : '', tickformat: S.apiMetric === 'cost' ? '' : '.2s' } });

  const models = topWithOther([...groupBy(cost, r => r.model || 'other').entries()].map(([k, g]) => [k, sum(g, r => r.usd)]));
  donut('c-api-model', models.map(e => e[0]), models.map(e => e[1]), models.map(e => modelColors.get(e[0]) || SLOTS[(models.indexOf(e) + 2) % 8]),
    usd(sum(cost, r => r.usd)), 'API cost', '<b>%{label}</b><br>$%{value:.2f} · %{percent}<extra></extra>');

  const apps = [...groupBy(cost, r => r.keyId || '').entries()].map(([k, g]) => ({ k, usd: sum(g, r => r.usd) })).sort((a, b) => a.usd - b.usd);
  const usageByKey = groupBy(usage, r => r.keyId || '');
  plot('c-api-app', [{
    type: 'bar', orientation: 'h', y: apps.map(a => keyName(a.k)), x: apps.map(a => a.usd),
    customdata: apps.map(a => { const g = usageByKey.get(a.k) || []; return [compact(sum(g, r => r.total)), int(sum(g, r => r.requests))]; }),
    marker: { color: apps.map(a => keyColors.get(a.k) || OTHER) },
    hovertemplate: '<b>%{y}</b><br>$%{x:.2f}<br>%{customdata[0]} tokens · %{customdata[1]} requests<extra></extra>',
  }], { margin: { l: 170, r: 20, t: 6, b: 36 }, bargap: 0.35, xaxis: { ...baseLayout().xaxis, gridcolor: GRID, tickprefix: '$' }, yaxis: { ...baseLayout().yaxis, gridcolor: 'rgba(0,0,0,0)', automargin: true, rangemode: 'normal' } });

  const keys = [...new Set([...cost, ...usage].map(r => r.keyId || ''))].map(k => {
    const c = (groupBy(cost, r => r.keyId || '').get(k)) || [];
    const u = usageByKey.get(k) || [];
    return { k, usd: sum(c, r => r.usd), tokens: sum(u, r => r.total), requests: sum(u, r => r.requests), models: [...new Set(u.map(r => r.model).filter(Boolean))] };
  }).sort((a, b) => b.usd - a.usd);
  $('t-api').innerHTML = `<table><thead><tr><th>App (API key)</th><th>Models</th><th class="num">Requests</th><th class="num">Tokens</th><th class="num">Cost</th></tr></thead><tbody>${
    keys.map(r => `<tr><td><span class="dot" style="background:${keyColors.get(r.k) || OTHER}"></span>${esc(keyName(r.k))}</td><td class="muted small">${r.models.map(esc).join(', ')}</td><td class="num">${int(r.requests)}</td><td class="num">${compact(r.tokens)}</td><td class="num">${usd(r.usd)}</td></tr>`).join('')
  }</tbody></table>`;
}

function wireCardControls() {
  document.querySelectorAll('#metric button').forEach(b => b.addEventListener('click', () => { S.metric = b.dataset.m; renderActivity(filtered()); }));
  document.querySelectorAll('#api-metric button').forEach(b => b.addEventListener('click', () => { S.apiMetric = b.dataset.m; renderApi(); }));
}

function setFilter(name, value) {
  S.filters[name] = value;
  render();
}

// ---------- Excel export ----------
function buildSheets() {
  const sessions = filtered();
  const f = S.filters;
  const projs = projectStats(sessions);
  const days = dayRange(sessions);
  const byDay = groupBy(sessions, s => dayKey(s.end));
  const sheets = [
    { name: 'Summary', columns: [{ header: 'Item', key: 'k', width: 34 }, { header: 'Value', key: 'v', width: 40 }], rows: [
      { k: 'Exported', v: new Date().toLocaleString() },
      { k: 'Date range', v: f.days ? `Last ${f.days} days` : 'All' },
      { k: 'Computer filter', v: f.computer || 'All' },
      { k: 'Project filter', v: f.project ? projs[0]?.name || f.project : 'All' },
      { k: 'Model filter', v: f.model || 'All' },
      { k: 'Sessions', v: sessions.length },
      { k: 'Projects', v: projs.length },
      { k: 'Active hours', v: Number(hours(sum(sessions, s => s.activeMinutes)).toFixed(1)) },
      { k: 'Prompts', v: sum(sessions, s => s.prompts) },
      { k: 'Claude Code tokens', v: sum(sessions, s => s.tokens.total) },
      { k: 'Claude Code value (USD, API prices)', v: Number(sum(sessions, s => s.costUSD).toFixed(2)) },
      { k: 'API cost (USD)', v: Number(sum(apiRows('cost'), r => r.usd).toFixed(2)) },
    ] },
    { name: 'Sessions', columns: [
      { header: 'Start', key: 'start', width: 20, numFmt: 'yyyy-mm-dd hh:mm' }, { header: 'End', key: 'end', width: 20, numFmt: 'yyyy-mm-dd hh:mm' },
      { header: 'Computer', key: 'computer' }, { header: 'Project', key: 'project', width: 22 }, { header: 'Folder', key: 'cwd', width: 40 },
      { header: 'Title', key: 'title', width: 40 }, { header: 'First prompt', key: 'firstPrompt', width: 70 },
      { header: 'Active minutes', key: 'activeMinutes' }, { header: 'Prompts', key: 'prompts', width: 10 },
      { header: 'Input tokens', key: 'input' }, { header: 'Output tokens', key: 'output' }, { header: 'Cache read tokens', key: 'cacheRead' }, { header: 'Cache write tokens', key: 'cacheWrite' }, { header: 'Total tokens', key: 'total' },
      { header: 'Model', key: 'model', width: 20 }, { header: 'Git branch', key: 'gitBranch' }, { header: 'Value USD', key: 'costUSD', numFmt: '$#,##0.00' },
      { header: 'Lines added', key: 'linesAdded' }, { header: 'Lines removed', key: 'linesRemoved' }, { header: 'Claude Code version', key: 'version' }, { header: 'Session ID', key: 'sessionId', width: 38 },
    ], rows: sessions.map(s => ({ ...s, ...s.tokens, start: new Date(s.start), end: new Date(s.end), firstPrompt: (s.firstPrompt || '').slice(0, 32000) })) },
    { name: 'Projects', columns: [
      { header: 'Project', key: 'name', width: 24 }, { header: 'Folders', key: 'paths', width: 50 }, { header: 'Computers', key: 'computers', width: 30 },
      { header: 'Sessions', key: 'n' }, { header: 'Active hours', key: 'h' }, { header: 'Prompts', key: 'prompts' }, { header: 'Tokens', key: 'tokens' }, { header: 'Value USD', key: 'cost', numFmt: '$#,##0.00' }, { header: 'Last active', key: 'last', width: 20, numFmt: 'yyyy-mm-dd hh:mm' },
    ], rows: projs.map(p => ({ name: p.name, paths: p.paths.join('; '), computers: p.computers.join(', '), n: p.sessions.length, h: Number(hours(p.minutes).toFixed(2)), prompts: p.prompts, tokens: p.tokens, cost: p.cost, last: new Date(p.last) })) },
    { name: 'Computers', columns: [{ header: 'Computer', key: 'c', width: 24 }, { header: 'Sessions', key: 'n' }, { header: 'Active hours', key: 'h' }, { header: 'Tokens', key: 't' }, { header: 'Last update', key: 'u', width: 22 }],
      rows: [...groupBy(sessions, s => s.computer).entries()].map(([c, g]) => ({ c, n: g.length, h: Number(hours(sum(g, s => s.activeMinutes)).toFixed(2)), t: sum(g, s => s.tokens.total), u: S.app.data.computers.find(x => x.computer === c)?.updatedAt || '' })) },
    { name: 'Daily', columns: [{ header: 'Date', key: 'd', width: 14 }, { header: 'Sessions', key: 'n' }, { header: 'Active hours', key: 'h' }, { header: 'Prompts', key: 'p' }, { header: 'Tokens', key: 't' }],
      rows: days.map(d => { const g = byDay.get(d) || []; return { d, n: g.length, h: Number(hours(sum(g, s => s.activeMinutes)).toFixed(2)), p: sum(g, s => s.prompts), t: sum(g, s => s.tokens.total) }; }) },
  ];
  if (S.app.data.api) {
    sheets.push({ name: 'API usage', columns: [{ header: 'Date', key: 'date', width: 14 }, { header: 'App (API key)', key: 'app', width: 30 }, { header: 'Model', key: 'model', width: 22 }, { header: 'Requests', key: 'requests' }, { header: 'Input', key: 'input' }, { header: 'Output', key: 'output' }, { header: 'Cache read', key: 'cacheRead' }, { header: 'Cache write', key: 'cacheWrite' }, { header: 'Total tokens', key: 'total' }],
      rows: apiRows('usage').map(r => ({ ...r, app: keyName(r.keyId) })) });
    sheets.push({ name: 'API cost', columns: [{ header: 'Date', key: 'date', width: 14 }, { header: 'App (API key)', key: 'app', width: 30 }, { header: 'Model', key: 'model', width: 22 }, { header: 'Cost USD', key: 'usd', numFmt: '$#,##0.00' }],
      rows: apiRows('cost').map(r => ({ ...r, app: keyName(r.keyId) })) });
  }
  return sheets;
}

// ---------- Setup ----------
function openSetup() {
  const st = S.app;
  const cfg = st.config;
  const accounts = [];
  if (st.detectedAccount) accounts.push({ ...st.detectedAccount, note: 'signed in to Claude Code on this computer' });
  if (st.sharedAccount && !accounts.some(a => a.accountUuid === st.sharedAccount.accountUuid)) accounts.push({ ...st.sharedAccount, note: 'chosen on another computer' });
  if (cfg.trackedAccount && !accounts.some(a => a.accountUuid === cfg.trackedAccount.accountUuid)) accounts.push({ ...cfg.trackedAccount, note: 'tracked now' });
  const chosen = cfg.trackedAccount?.accountUuid || st.sharedAccount?.accountUuid || accounts[0]?.accountUuid;
  const mismatch = st.sharedAccount && st.detectedAccount && st.sharedAccount.accountUuid !== st.detectedAccount.accountUuid;
  const el = $('setup');
  el.innerHTML = `<div class="setup">
    <h2>${cfg.trackedAccount ? 'Settings' : 'Set up Claude Project Tracker'}</h2>
    <div class="muted">Everything stays on your computers and your synced folder. The app never asks for your Claude password.</div>

    <div class="step"><h3><span class="n">1</span>Claude account to track</h3>
      ${accounts.length ? accounts.map(a => `<label class="radio"><input type="radio" name="acct" value="${esc(a.accountUuid)}" ${a.accountUuid === chosen ? 'checked' : ''}><div><b>${esc(a.email || a.accountUuid)}</b><div class="muted small">${esc(a.note)}</div></div></label>`).join('')
        : '<div class="notice">No Claude Code sign-in found on this computer. Open a terminal, run <code>claude</code>, sign in, then reopen this window.</div>'}
      ${mismatch ? '<div class="notice">Claude Code on this computer is signed in to a different account than the one chosen on your other computers. Sessions from other accounts are skipped.</div>' : ''}
    </div>

    <div class="step"><h3><span class="n">2</span>Synced folder</h3>
      <p>Pick a folder inside Google Drive, OneDrive, Dropbox or iCloud. Pick the same one on every computer. The app makes a "Claude Project Tracker Data" folder inside it.</p>
      <div class="row"><input class="field" id="s-folder" readonly value="${esc(cfg.syncFolder || '')}" placeholder="No folder chosen"><button class="btn" id="s-choose">Choose…</button></div>
    </div>

    <div class="step"><h3><span class="n">3</span>Name for this computer</h3>
      <input class="field" id="s-name" value="${esc(cfg.computerName || st.hostname)}">
    </div>

    <div class="step"><h3><span class="n">4</span>Admin API key <span class="muted small">(optional, for API tracking)</span></h3>
      <p>Create it in the Claude Console under Settings, Admin keys. It starts with <code>sk-ant-admin</code>. It is stored encrypted on this computer only.</p>
      <input class="field" id="s-key" type="password" autocomplete="off" placeholder="${cfg.hasAdminKey ? 'Saved. Leave blank to keep it.' : 'sk-ant-admin…'}">
      ${cfg.hasAdminKey ? '<label class="small muted" style="display:block;margin-top:8px"><input type="checkbox" id="s-key-remove"> Remove the saved key</label>' : ''}
    </div>

    <div class="step"><h3><span class="n">5</span>Do-not-track folders <span class="muted small">(optional)</span></h3>
      <p>One folder path per line. Sessions in these folders and their subfolders are never recorded.</p>
      <textarea class="field" id="s-excl">${esc((cfg.excludes || []).join('\n'))}</textarea>
    </div>

    <div class="error-text" id="s-error"></div>
    <div class="actions">
      ${cfg.trackedAccount ? '<div class="left"><button class="btn" id="s-open">Open data folder</button><button class="btn danger" id="s-clear">Remove this computer\'s records</button></div><button class="btn" id="s-cancel">Cancel</button>' : ''}
      <button class="btn primary" id="s-save">${cfg.trackedAccount ? 'Save' : 'Save and update'}</button>
    </div></div>`;
  el.classList.remove('hidden');

  $('s-choose').onclick = async () => { const p = await tracker.chooseFolder(); if (p) $('s-folder').value = p; };
  if ($('s-cancel')) $('s-cancel').onclick = () => el.classList.add('hidden');
  if ($('s-open')) $('s-open').onclick = () => tracker.openDataFolder();
  if ($('s-clear')) $('s-clear').onclick = async () => {
    const btn = $('s-clear');
    if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'Click again to remove'; return; }
    S.app = await tracker.clearMachine();
    el.classList.add('hidden');
    render();
    toast('Removed this computer\'s records from the synced folder.');
  };
  $('s-save').onclick = async () => {
    const pick = document.querySelector('input[name="acct"]:checked');
    const err = $('s-error');
    err.textContent = '';
    if (!pick) { err.textContent = 'Choose a Claude account first.'; return; }
    if (!$('s-folder').value) { err.textContent = 'Choose a synced folder.'; return; }
    const acct = accounts.find(a => a.accountUuid === pick.value);
    const removeKey = $('s-key-remove')?.checked;
    const keyVal = $('s-key').value.trim();
    $('s-save').disabled = true;
    const firstRun = !cfg.trackedAccount;
    const r = await tracker.saveSetup({
      trackedAccount: { accountUuid: acct.accountUuid, email: acct.email },
      syncFolder: $('s-folder').value,
      computerName: $('s-name').value,
      excludes: $('s-excl').value.split(/\r?\n/),
      adminKey: removeKey ? '' : (keyVal || undefined),
    });
    $('s-save').disabled = false;
    if (!r.ok) { err.textContent = r.error; return; }
    S.app = r.state;
    el.classList.add('hidden');
    render();
    if (firstRun) runUpdate();
  };
}

// ---------- Colors panel ----------
function openColors() {
  const el = $('colors');
  if (!S.app.config.syncFolder) { toast('Finish setup first. Colors are saved in your synced folder.', true); return; }
  assignColors();
  const custom = userColors();
  const all = S.app.data.sessions;
  const comps = [...groupBy(all, s => s.computer).entries()].sort((a, b) => b[1].length - a[1].length);
  const projs = [...groupBy(all, projKey).entries()].sort((a, b) => b[1].length - a[1].length);
  const row = (kind, key, name, count, color) => `
    <div class="color-row">
      <input type="color" value="${color}" data-kind="${kind}" data-key="${esc(key)}" aria-label="Color for ${esc(name)}">
      <span class="name" title="${esc(name)}">${esc(name)}</span>
      ${custom[kind][key] ? '<span class="custom-tag">custom</span>' : ''}
      <span class="count">${count}</span>
      ${custom[kind][key] ? `<button class="link" data-reset="${kind}" data-key="${esc(key)}">Reset</button>` : ''}
    </div>`;
  el.innerHTML = `<div class="setup" style="width:min(860px,100%)">
    <h2>Colors</h2>
    <div class="muted">Pick a color for any project or computer. Every chart and table uses it. Colors are saved in your synced folder, so all your computers match. Charts show the 7 busiest names in their own color and fold the rest into a gray "Other".</div>
    <div class="color-cols">
      <div><h3>Projects <span class="muted small">(sessions)</span></h3><div class="color-list">${projs.map(([k, g]) => row('projects', k, g[0].project, g.length, projectColors.get(k) || OTHER)).join('')}</div></div>
      <div><h3>Computers <span class="muted small">(sessions)</span></h3><div class="color-list">${comps.map(([k, g]) => row('computers', k, k, g.length, computerColors.get(k) || OTHER)).join('')}</div></div>
    </div>
    <div class="actions"><div class="left"><button class="btn danger" id="c-reset-all">Reset all colors</button></div><button class="btn primary" id="c-done">Done</button></div>
  </div>`;
  el.classList.remove('hidden');

  const persist = async () => {
    const saved = await tracker.saveColors(userColors());
    if (saved) S.app.data.colors = saved;
    render();
    const scroll = [...el.querySelectorAll('.color-list')].map(l => l.scrollTop);
    openColors(); // redraw the panel so "custom" tags and Reset links update
    el.querySelectorAll('.color-list').forEach((l, i) => { l.scrollTop = scroll[i] || 0; });
  };
  el.querySelectorAll('input[type=color]').forEach(inp => {
    inp.addEventListener('change', () => { userColors()[inp.dataset.kind][inp.dataset.key] = inp.value; persist(); });
  });
  el.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => { delete userColors()[b.dataset.reset][b.dataset.key]; persist(); }));
  $('c-reset-all').onclick = () => {
    const b = $('c-reset-all');
    if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Click again to reset'; return; }
    S.app.data.colors = { computers: {}, projects: {} };
    persist();
  };
  $('c-done').onclick = () => el.classList.add('hidden');
}

// ---------- Actions ----------
async function runUpdate() {
  if (S.busy) return;
  if (!S.app.config.trackedAccount) { openSetup(); return; }
  S.busy = true;
  const b = $('btn-update');
  b.disabled = true;
  b.innerHTML = '<span class="spin"></span>Updating…';
  document.getElementById('dash').style.opacity = 0.55;
  try {
    const r = await tracker.update();
    if (!r.ok) { toast(esc(r.error), true); return; }
    S.app = r.state;
    render();
    toast(r.notes.map(esc).join('<br>') + (r.apiError ? `<br><span style="color:var(--bad)">${esc(r.apiError)}</span>` : ''), !!r.apiError);
  } catch (e) {
    toast('Update failed: ' + esc(e.message), true);
  } finally {
    S.busy = false;
    b.disabled = false;
    b.textContent = 'Update';
    document.getElementById('dash').style.opacity = 1;
  }
}

function wire() {
  $('btn-update').onclick = runUpdate;
  $('btn-settings').onclick = openSetup;
  $('btn-colors').onclick = openColors;
  document.querySelectorAll('#viewby button').forEach(b => b.onclick = () => {
    S.viewBy = b.dataset.v;
    localStorage.setItem('viewBy', S.viewBy);
    render();
  });
  $('btn-png').onclick = async () => {
    $('toast').classList.add('hidden');
    const f = await tracker.exportPng();
    if (f) toast(`Saved screenshot.<br><a href="#" id="show-file" style="color:var(--accent)">Show in folder</a>`);
    if (f) $('show-file').onclick = e => { e.preventDefault(); tracker.showFile(f); };
  };
  $('btn-xlsx').onclick = async () => {
    const f = await tracker.exportXlsx(buildSheets());
    if (f) toast(`Saved Excel workbook.<br><a href="#" id="show-file" style="color:var(--accent)">Show in folder</a>`);
    if (f) $('show-file').onclick = e => { e.preventDefault(); tracker.showFile(f); };
  };
  document.querySelectorAll('#range button').forEach(b => b.onclick = () => setFilter('days', Number(b.dataset.days)));
  $('f-computer').onchange = e => setFilter('computer', e.target.value);
  $('f-project').onchange = e => setFilter('project', e.target.value);
  $('f-model').onchange = e => setFilter('model', e.target.value);
  $('btn-clear').onclick = () => { S.filters = { ...S.filters, computer: '', project: '', model: '' }; render(); };
}

(async function init() {
  wire();
  S.app = await tracker.getState();
  render();
  if (!S.app.config.trackedAccount || !S.app.config.syncFolder) openSetup();
})();
