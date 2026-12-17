import { GitHub } from './api.js';
import * as P from './prefs.js';
import { DEFAULT_DATA_REPO, POLL_MS, FALLBACK_CONFIG } from './config.js';

const AUTH_KEY = 'rc_auth_v1';
const CACHE_PREFIX = 'rc_cache_v1:';
const SIGNIN_MSG_KEY = 'rc_signin_msg';
const STATUSES = ['Open', 'In Progress', 'Blocked', 'Done'];
const PRIORITIES = ['High', 'Medium', 'Low'];
const PALETTE = ['#6fbf8a', '#7aa2f7', '#d9b45a', '#b58cf0', '#e58a6f', '#5cc4c4'];

const S = {
  prefs: P.loadPrefs(),
  auth: null,
  gh: null,
  user: null,
  config: null,
  milestones: [],
  weekNo: null,
  issues: [],
  issuesLoaded: false,
  comments: new Map(),
  openComments: new Set(),
  modalN: null,
  requests: [],
  reqFilter: 'open',
  search: '',
  syncing: false,
  syncError: null,
  lastSync: 0,
  lastAttempt: 0,
  pendingRender: false,
  weekSig: '',
  repoLabels: null,    // label names in the data repo, for tag suggestions
  notePreview: false,  // task popup: show the rendered Markdown instead of the editor
  previewText: '',
  mdCache: new Map(),
  editingComment: null,
};

/* ================= utilities ================= */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const slug = (s) => s.toLowerCase().replace(/\s+/g, '-');
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '#8f99a6');

function linkify(text) {
  return esc(text)
    .replace(/https?:\/\/[^\s<]+/g, (u) => {
      const trail = u.match(/[.,;:!?)]+$/)?.[0] || '';
      const url = trail ? u.slice(0, -trail.length) : u;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`;
    })
    .replace(/\n/g, '<br>');
}

const pad = (n) => String(n).padStart(2, '0');
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function toISO(dt) {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
function addDays(s, n) {
  const d = parseISO(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toISO(d);
}
function fmtMonday(s) {
  return parseISO(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
function nextMondayISO() {
  const t = todayISO();
  return addDays(t, (8 - parseISO(t).getUTCDay()) % 7);
}
function fmtTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 20) return 'just now';
  if (s < 90) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function autosize(t) {
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 2 + 'px';
}

function isEditingIn(sel) {
  const a = document.activeElement;
  if (!a || !a.closest || !a.closest(sel)) return false;
  if (a.closest('.add-form')) return false; // add-task drafts survive re-renders (see keepAddDrafts)
  return a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && ['text', 'search'].includes(a.type));
}

const ICON = {
  gear: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  comment: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  bell: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>',
};

/* ================= toast + confirm ================= */

let toastTimer = null;
function toast(msg, opts = {}) {
  if (typeof opts === 'string') opts = { type: opts };
  const el = $('#toast');
  el.className = `toast show ${opts.type || ''}`;
  el.innerHTML = `<span>${esc(msg)}</span>${opts.action ? `<button type="button" class="link-btn strong" id="toastAction">${esc(opts.action.label)}</button>` : ''}<button type="button" class="icon-btn" id="toastClose" aria-label="Dismiss">✕</button>`;
  const hide = () => { el.className = 'toast'; };
  $('#toastClose').onclick = hide;
  if (opts.action) $('#toastAction').onclick = () => { hide(); opts.action.fn(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, opts.action ? 7000 : opts.type === 'error' ? 6000 : 3600);
}

function confirmDialog({ title, body, ok = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const root = $('#confirmRoot');
    root.innerHTML = `<div class="backdrop confirm-backdrop"><div class="modal modal-sm" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
      <h3>${esc(title)}</h3><p class="muted pre">${esc(body)}</p>
      <div class="modal-foot end"><button type="button" class="btn" data-c="0">Cancel</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-c="1">${esc(ok)}</button></div>
    </div></div>`;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    const done = (v) => { root.innerHTML = ''; document.removeEventListener('keydown', onKey, true); resolve(v); };
    root.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => done(b.dataset.c === '1'); });
    root.querySelector('.backdrop').onclick = (e) => { if (e.target === e.currentTarget) done(false); };
    document.addEventListener('keydown', onKey, true);
    root.querySelector('[data-c="1"]').focus();
  });
}

/* ================= data helpers ================= */

function slimIssue(i) {
  return {
    number: i.number,
    title: i.title,
    body: (i.body || '').replace(/\r\n/g, '\n'),
    state: i.state,
    state_reason: i.state_reason || null,
    labels: (i.labels || []).map((l) => (typeof l === 'string' ? { name: l } : { name: l.name })),
    assignees: (i.assignees || []).map((a) => ({ login: a.login })),
    comments: i.comments || 0,
    html_url: i.html_url || '',
    updated_at: i.updated_at || '',
    milestone: i.milestone?.number ?? null,
    _pending: false,
  };
}
const slimMs = (m) => ({ number: m.number, title: m.title, description: (m.description || '').replace(/\r\n/g, '\n'), state: m.state });
const slimComment = (c) => ({ id: c.id, login: c.user?.login || 'ghost', avatar: c.user?.avatar_url ? c.user.avatar_url + (c.user.avatar_url.includes('?') ? '&' : '?') + 's=40' : '', body: (c.body || '').replace(/\r\n/g, '\n'), created_at: c.created_at });

const labelNames = (i) => i.labels.map((l) => l.name);
// Labels the tracker manages itself; anything else on an issue is a free-form tag.
const SYSTEM_LABEL = /^(owner|priority|status|kind|request):|^app-request$/i;
const tagsOf = (i) => labelNames(i).filter((l) => !SYSTEM_LABEL.test(l));
const tagChips = (i) => tagsOf(i).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
const issueByN = (n) => S.issues.find((i) => i.number === n) || S.requests.find((i) => i.number === n);
const slimRequest = (i) => ({ ...slimIssue(i), author: i.user?.login || 'ghost', created_at: i.created_at || '' });
const isRemoved = (i) => i.state === 'closed' && i.state_reason === 'not_planned';

function ownerOf(i) {
  const o = labelNames(i).find((n) => n.startsWith('owner:'));
  if (o) return o.slice(6).toLowerCase();
  const logins = i.assignees.map((a) => a.login.toLowerCase());
  const m = (S.config?.team || []).find((t) => t.github && logins.includes(t.github.toLowerCase()));
  return m ? String(m.id).toLowerCase() : 'unassigned';
}
function priorityOf(i) {
  const p = labelNames(i).find((n) => n.startsWith('priority:'));
  const v = p ? p.slice(9).toLowerCase() : 'medium';
  return v === 'high' ? 'High' : v === 'low' ? 'Low' : 'Medium';
}
function statusOf(i) {
  if (i.state === 'closed') return 'Done';
  const n = labelNames(i);
  if (n.includes('status:blocked')) return 'Blocked';
  if (n.includes('status:in-progress')) return 'In Progress';
  return 'Open';
}

function tasks() {
  return S.issues.filter((i) => !isRemoved(i)).sort((a, b) => (a._pending ? 1e12 : a.number) - (b._pending ? 1e12 : b.number));
}

function team() {
  const list = (S.config?.team || []).map((t, idx) => ({
    id: String(t.id).toLowerCase(),
    name: t.name || t.id,
    role: t.role || '',
    color: safeColor(t.color || PALETTE[idx % PALETTE.length]),
    github: t.github || '',
  }));
  const ids = new Set(list.map((t) => t.id));
  const ts = tasks();
  ts.forEach((i) => {
    const o = ownerOf(i);
    if (o !== 'unassigned' && !ids.has(o)) {
      ids.add(o);
      list.push({ id: o, name: cap(o), role: '', color: PALETTE[list.length % PALETTE.length], github: '' });
    }
  });
  if (ts.some((i) => ownerOf(i) === 'unassigned')) {
    list.push({ id: 'unassigned', name: 'Unassigned', role: 'Tasks with no owner yet', color: '#8f99a6', github: '', pseudo: true });
  }
  return list;
}
const member = (id) => team().find((t) => t.id === id);
function meId() {
  const login = S.user?.login?.toLowerCase();
  const m = (S.config?.team || []).find((t) => t.github && t.github.toLowerCase() === login);
  return m ? String(m.id).toLowerCase() : null;
}
function visibleMembers() {
  const t = team();
  return S.prefs.activeTab === 'all' ? t : t.filter((m) => m.id === S.prefs.activeTab);
}

function weeks() {
  return S.milestones
    .map((m) => ({ n: m.number, monday: (m.title.match(/(\d{4}-\d{2}-\d{2})/) || [])[1], m }))
    .filter((w) => w.monday)
    .sort((a, b) => a.monday.localeCompare(b.monday));
}
function defaultWeek(ws) {
  const today = todayISO();
  let pick = null;
  for (const w of ws) if (w.monday <= today) pick = w;
  return (pick || ws[0])?.n ?? null;
}
const currentWeek = () => weeks().find((w) => w.n === S.weekNo) || null;

// Weekly focus lives in the milestone description, one line per person:
//   - **Kris** (kris): text
const FOCUS_RE = /^- \*\*(.+?)\*\* \(([\w-]+)\): ?(.*)$/;
function parseFocus(desc) {
  const out = {};
  for (const line of (desc || '').split('\n')) {
    const m = line.match(FOCUS_RE);
    if (m) out[m[2]] = m[3];
  }
  return out;
}
function setFocusLine(desc, id, text) {
  const lines = (desc || '').split('\n');
  const line = `- **${member(id)?.name || id}** (${id}): ${text.replace(/\s*\n\s*/g, ' ').trim()}`;
  const idx = lines.findIndex((l) => l.match(FOCUS_RE)?.[2] === id);
  if (idx >= 0) lines[idx] = line;
  else {
    if (!lines.some((l) => l.trim() === '**Weekly focus**')) lines.push('**Weekly focus**');
    lines.push(line);
  }
  return lines.join('\n').trim();
}

function matchesFilters(i) {
  const done = i.state === 'closed';
  if (S.prefs.statusFilter === 'open' && done) return false;
  if (S.prefs.statusFilter === 'done' && !done) return false;
  const q = S.search.trim().toLowerCase();
  if (!q) return true;
  return [i.title, i.body, priorityOf(i), statusOf(i), `#${i.number}`, ...tagsOf(i)].some((s) => s.toLowerCase().includes(q));
}

/* ================= cache ================= */

function saveCache() {
  if (!S.auth) return;
  try {
    localStorage.setItem(CACHE_PREFIX + S.auth.repo, JSON.stringify({
      config: S.config, milestones: S.milestones, weekNo: S.weekNo, user: S.user,
      issues: S.issues.filter((i) => !i._pending),
      requests: S.requests,
    }));
  } catch {}
}
function loadCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_PREFIX + S.auth.repo) || 'null');
    if (!c) return;
    S.config = c.config || null;
    S.milestones = c.milestones || [];
    S.user = c.user || null;
    S.weekNo = defaultWeek(weeks());
    if (c.weekNo === S.weekNo) S.issues = c.issues || [];
    S.requests = c.requests || [];
  } catch {}
}

/* ================= rendering ================= */

function renderShell() {
  $('#app').innerHTML = `
  <header class="topbar">
    <div class="wrap">
      <div class="topbar-row">
        <div class="brand" id="brand"></div>
        <div class="controls">
          <label class="week-pill"><span class="eyebrow">Monday Push:</span><select id="weekSelect" aria-label="Select Monday sprint week"></select></label>
          <button type="button" id="pushBtn" class="btn" title="Move open tasks to next Monday's week">Push Next Monday (+7d)</button>
          <button type="button" id="copyBtn" class="btn">Copy Monday Update Summary</button>
          <div class="seg" id="viewToggle" role="group" aria-label="View">
            <button type="button" data-view="cards">Cards</button><button type="button" data-view="board">Board</button><button type="button" data-view="requests" title="Request a change to this app">Requests <span id="reqCount" class="seg-count" hidden></span></button>
          </div>
          <button type="button" id="settingsBtn" class="btn btn-icon" aria-label="Settings" title="Theme & settings">${ICON.gear}</button>
        </div>
      </div>
      <div class="tabs-row">
        <nav class="tabs" id="tabs" aria-label="Team member views"></nav>
        <div id="syncStatus" class="sync"></div>
      </div>
    </div>
  </header>
  <main class="wrap main">
    <section class="panel filterbar">
      <div class="progress-block">
        <div class="progress-head"><h2 id="sprintHeading"></h2><span id="progressStats"></span></div>
        <div class="progress"><div id="progressFill"></div></div>
      </div>
      <div class="filters">
        <input id="search" class="input" type="text" placeholder="Filter tasks, specs, agencies..." aria-label="Filter tasks" />
        <div class="seg" id="statusFilter" role="group" aria-label="Task status filter">
          <button type="button" data-filter="all">All</button><button type="button" data-filter="open">Open</button><button type="button" data-filter="done">Done</button>
        </div>
      </div>
    </section>
    <section id="grid" class="grid"></section>
    <section class="panel summary-panel">
      <div class="summary-head">
        <h3>Monday Check-In Preview</h3>
        <p class="muted small">Updates automatically as you check tasks, edit notes, or add items. Click "Copy Monday Update Summary" above to copy to clipboard.</p>
      </div>
      <pre id="summary"></pre>
    </section>
  </main>
  <footer class="footer"><span id="footerText"></span> • Synced with GitHub Issues • <a id="repoLink" target="_blank" rel="noopener">Open data repo</a></footer>`;
  $('#search').value = S.search;
  $('#repoLink').href = `https://github.com/${S.auth.repo}/issues`;
}

function update() {
  renderBrand();
  renderWeekSelect();
  renderFilters();
  renderBody();
  renderSync();
}

function renderBrand() {
  const p = { ...FALLBACK_CONFIG.project, ...(S.config?.project || {}) };
  $('#brand').innerHTML = `
    ${p.badge || p.subtitle ? `<div class="brand-row">${p.badge ? `<span class="chip chip-accent">${esc(p.badge)}</span>` : ''}${p.subtitle ? `<span class="muted small">${esc(p.subtitle)}</span>` : ''}</div>` : ''}
    <h1>${esc(p.title)}</h1>`;
  $('#footerText').textContent = p.footer || '';
  document.title = [p.title, p.badge].filter(Boolean).join(' — ');
}

function renderWeekSelect() {
  const ws = weeks();
  const sig = ws.map((w) => w.n + w.monday).join('|') + ':' + S.weekNo;
  if (sig === S.weekSig) return;
  S.weekSig = sig;
  const sel = $('#weekSelect');
  sel.innerHTML = ws.length
    ? ws.map((w, idx) => `<option value="${w.n}" ${w.n === S.weekNo ? 'selected' : ''}>Week of ${fmtMonday(w.monday)}${idx === 0 ? ' (Launch)' : ''}</option>`).join('')
    : '<option>No weeks yet</option>';
  sel.disabled = !ws.length;
}

function renderFilters() {
  document.querySelectorAll('#statusFilter [data-filter]').forEach((b) => b.classList.toggle('is-active', b.dataset.filter === S.prefs.statusFilter));
  document.querySelectorAll('#viewToggle [data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === S.prefs.view));
  document.body.classList.toggle('view-requests', S.prefs.view === 'requests');
  const open = S.requests.filter((r) => r.state === 'open').length;
  const badge = $('#reqCount');
  if (badge) { badge.textContent = open; badge.hidden = !open; }
}

function renderTabs() {
  const ts = tasks();
  const t = team();
  if (S.prefs.activeTab !== 'all' && !t.some((m) => m.id === S.prefs.activeTab)) S.prefs.activeTab = 'all';
  const me = meId();
  const items = [{ id: 'all', name: 'All', count: ts.length }, ...t.map((m) => ({ id: m.id, name: m.name, color: m.color, count: ts.filter((i) => ownerOf(i) === m.id).length, me: m.id === me }))];
  $('#tabs').innerHTML = items.map((x) => `
    <button type="button" class="tab ${S.prefs.activeTab === x.id ? 'is-active' : ''}" data-tab="${esc(x.id)}" ${x.color ? `style="--m:${x.color}"` : ''}>
      ${x.color ? '<span class="tab-dot"></span>' : ''}<span>${esc(x.name)}${x.me ? ' <span class="you">(you)</span>' : ''}</span><span class="count">${x.count}</span>
    </button>`).join('');
}

function renderSync() {
  const el = $('#syncStatus');
  if (!el) return;
  let cls = 'ok';
  let txt = 'Connecting…';
  if (S.syncing && !S.lastSync) { cls = 'busy'; txt = 'Loading…'; }
  else if (S.syncing) { cls = 'busy'; txt = 'Syncing…'; }
  else if (S.syncError) { cls = 'err'; txt = S.syncError; }
  else if (S.lastSync) txt = `Synced ${ago(S.lastSync)}`;
  el.className = `sync ${cls}`;
  el.innerHTML = `<span class="sync-dot"></span><span class="sync-text" title="${esc(txt)}">${esc(txt)}</span><button type="button" class="icon-btn" id="refreshBtn" title="Refresh now" aria-label="Refresh now">${ICON.refresh}</button>`;
}

function renderProgress() {
  const wk = currentWeek();
  const ids = new Set(visibleMembers().map((m) => m.id));
  const ts = tasks().filter((i) => ids.has(ownerOf(i)));
  const done = ts.filter((i) => i.state === 'closed').length;
  const pct = ts.length ? Math.round((done / ts.length) * 100) : 0;
  const scope = S.prefs.activeTab === 'all' ? 'All Team Deliverables' : `${member(S.prefs.activeTab)?.name || ''}'s Deliverables`;
  $('#sprintHeading').textContent = wk ? `Sprint Week of ${fmtMonday(wk.monday)} — ${scope}` : 'No sprint week yet';
  $('#progressStats').textContent = `${done} of ${ts.length} tasks complete (${pct}%)`;
  $('#progressFill').style.width = `${pct}%`;
}

function renderBody() {
  if (!$('#grid')) return;
  renderTabs();
  renderProgress();
  $('#summary').textContent = buildSummary();
  if (isEditingIn('#grid')) { S.pendingRender = true; return; }
  S.pendingRender = false;
  renderGrid();
}

// Keep a half-typed new task (title, owner, priority) and the cursor across a re-render.
function keepAddDrafts(g) {
  const a = document.activeElement;
  const key = (f) => f.dataset.owner || 'board';
  const drafts = [...g.querySelectorAll('.add-form')]
    .filter((f) => f.contains(a) || f.elements.namedItem('title').value)
    .map((f) => ({ key: key(f), focus: f.contains(a) ? a.name : null, vals: [...f.elements].filter((el) => el.name).map((el) => [el.name, el.value]) }));
  return () => {
    for (const d of drafts) {
      const f = [...g.querySelectorAll('.add-form')].find((x) => key(x) === d.key);
      if (!f) continue;
      for (const [name, v] of d.vals) {
        const el = f.elements.namedItem(name);
        if (el && (el.tagName !== 'SELECT' || [...el.options].some((o) => o.value === v))) el.value = v;
      }
      const el = d.focus && f.elements.namedItem(d.focus);
      if (el) { el.focus({ preventScroll: true }); if (el.type === 'text') el.setSelectionRange(el.value.length, el.value.length); }
    }
  };
}

function renderGrid() {
  const g = $('#grid');
  const restoreDrafts = keepAddDrafts(g);
  if (S.prefs.view === 'requests') {
    g.className = 'requests-wrap';
    g.innerHTML = requestsHTML();
    g.querySelectorAll('textarea.autosize').forEach(autosize);
    return;
  }
  const wk = currentWeek();
  if (!wk) {
    g.className = 'grid one';
    g.innerHTML = S.issuesLoaded || S.milestones.length
      ? `<div class="panel empty-state"><h3>No sprint weeks yet</h3><p class="muted">Start the first week to begin adding tasks.</p><button type="button" class="btn btn-primary" data-start-week>Start week of ${fmtMonday(nextMondayISO())}</button></div>`
      : '<div class="loading">Loading tasks from GitHub…</div>';
    return;
  }
  if (S.prefs.view === 'board') {
    g.className = 'board-wrap';
    g.innerHTML = boardHTML(wk);
  } else {
    const ms = visibleMembers();
    g.className = ms.length === 1 ? 'grid one' : 'grid';
    g.innerHTML = ms.length ? ms.map((m) => memberCardHTML(m, wk)).join('') : '<div class="panel empty-state"><p class="muted">No team members yet. Add them to config.json in the data repo.</p></div>';
  }
  g.querySelectorAll('textarea.autosize').forEach(autosize);
  restoreDrafts();
}

const prioritySelect = (pr) => `<select class="pill-select prio-${pr.toLowerCase()}" data-act="priority" aria-label="Priority">${PRIORITIES.map((p) => `<option ${p === pr ? 'selected' : ''}>${p}</option>`).join('')}</select>`;
const statusSelect = (st) => `<select class="pill-select status-${slug(st)}" data-act="status" aria-label="Status">${STATUSES.map((s) => `<option ${s === st ? 'selected' : ''}>${s}</option>`).join('')}</select>`;

function memberCardHTML(m, wk) {
  const all = tasks().filter((i) => ownerOf(i) === m.id);
  const done = all.filter((i) => i.state === 'closed').length;
  const shown = all.filter(matchesFilters);
  const focus = parseFocus(wk.m.description)[m.id] || '';
  return `<article class="card member" style="--m:${m.color}">
    <div class="card-head">
      <div class="name-row"><h3>${esc(m.name)}</h3><span class="chip chip-m">${done}/${all.length} Done</span></div>
      ${m.role ? `<p class="role">${esc(m.role)}</p>` : ''}
    </div>
    ${m.pseudo ? '' : `<div class="field"><label class="eyebrow" for="focus-${esc(m.id)}">Weekly Focus & Key Context</label>
      <textarea id="focus-${esc(m.id)}" class="input focus-input autosize" rows="1" data-focus="${esc(m.id)}" placeholder="Set ${esc(m.name)}'s primary focus or blocker for the week...">${esc(focus)}</textarea></div>`}
    <div class="task-list">${shown.length ? shown.map(taskRowHTML).join('') : '<div class="empty">No tasks match the current filter.</div>'}</div>
    ${m.pseudo ? '' : addFormHTML(m)}
  </article>`;
}

function taskRowHTML(i) {
  const st = statusOf(i);
  const done = st === 'Done';
  const open = S.openComments.has(i.number);
  return `<div class="task ${done ? 'is-done' : ''} ${i._pending ? 'is-pending' : ''}" data-n="${i.number}">
    <input type="checkbox" class="check" data-act="toggle" ${done ? 'checked' : ''} aria-label="Mark task complete: ${esc(i.title)}" />
    <div class="task-main">
      <div class="task-top">
        <button type="button" class="task-title" data-act="open" title="Open details">${esc(i.title)}</button>
        <div class="task-ctrls">
          ${prioritySelect(priorityOf(i))}
          ${statusSelect(st)}
          <button type="button" class="icon-btn" data-act="open" title="Task actions" aria-label="Task actions">${ICON.more}</button>
          <button type="button" class="icon-btn danger" data-act="remove" title="Remove task" aria-label="Remove task">✕</button>
        </div>
      </div>
      <textarea class="input note autosize" rows="1" data-act="note" placeholder="Add notes, blockers, or progress updates..." aria-label="Task notes">${esc(i.body)}</textarea>
      <div class="task-foot">
        <button type="button" class="link-btn" data-act="comments" aria-expanded="${open}">${ICON.comment} ${i.comments} ${i.comments === 1 ? 'comment' : 'comments'}</button>
        ${tagChips(i)}
        ${i.html_url ? `<a class="issue-link" href="${esc(i.html_url)}" target="_blank" rel="noopener" title="Open on GitHub">#${i.number}</a>` : '<span class="muted small">saving…</span>'}
      </div>
      ${open ? commentsHTML(i.number) : ''}
    </div>
  </div>`;
}

function commentsHTML(n) {
  return `<div class="comments">
    <div class="comment-list" data-comments-for="${n}">${commentListHTML(n)}</div>
    <form class="comment-form" data-n="${n}">
      <textarea class="input autosize" name="body" rows="2" placeholder="Add a quick update or note on this task... (Ctrl+Enter to post)" aria-label="New comment" required></textarea>
      <div class="comment-form-row"><span class="muted small">Posting as @${esc(S.user?.login || 'you')}</span><button type="submit" class="btn btn-primary btn-sm">Post</button></div>
    </form>
  </div>`;
}

function commentListHTML(n) {
  const c = S.comments.get(n);
  if (!c || c.loading) return '<div class="muted small">Loading comments…</div>';
  if (c.error) return `<div class="small err">${esc(c.error)}</div>`;
  if (!c.list.length) return '<div class="muted small">No comments yet.</div>';
  const me = S.user?.login?.toLowerCase();
  return c.list.map((x) => {
    const mine = me && x.login.toLowerCase() === me;
    const editing = mine && S.editingComment === x.id;
    const tools = mine && !editing ? `<span class="comment-tools"><button type="button" class="link-btn" data-act="c-edit" data-cid="${x.id}">Edit</button><button type="button" class="link-btn danger" data-act="c-del" data-cid="${x.id}">Delete</button></span>` : '';
    const text = editing
      ? `<div class="comment-edit"><textarea class="input autosize" rows="2" aria-label="Edit comment">${esc(x.body)}</textarea><div class="comment-form-row"><span></span><span class="row-gap"><button type="button" class="btn btn-sm" data-act="c-cancel">Cancel</button><button type="button" class="btn btn-primary btn-sm" data-act="c-save" data-cid="${x.id}">Save</button></span></div></div>`
      : `<div class="comment-text">${linkify(x.body)}</div>`;
    return `<div class="comment" data-cid="${x.id}">
    ${x.avatar ? `<img class="avatar" src="${esc(x.avatar)}" alt="" width="22" height="22" />` : '<span class="avatar"></span>'}
    <div class="comment-body"><div class="comment-meta"><b>${esc(x.login)}</b><span>${esc(fmtTime(x.created_at))}</span>${tools}</div>${text}</div>
  </div>`;
  }).join('');
}

function addFormHTML(m) {
  return `<form class="add-form" data-owner="${esc(m.id)}">
    <input class="input" type="text" name="title" required placeholder="Add a task for ${esc(m.name)} this week..." aria-label="New task title" />
    <select class="input select-sm" name="priority" aria-label="New task priority">${PRIORITIES.map((p) => `<option ${p === 'Medium' ? 'selected' : ''}>${p}</option>`).join('')}</select>
    <button type="submit" class="btn btn-sm">+ Add Task</button>
  </form>`;
}

function boardHTML(wk) {
  const tab = S.prefs.activeTab;
  const list = tasks().filter((i) => (tab === 'all' || ownerOf(i) === tab) && matchesFilters(i));
  const focus = parseFocus(wk.m.description);
  const people = visibleMembers().filter((m) => !m.pseudo);
  const strip = people.length ? `<div class="focus-strip">${people.map((m) => `
    <label class="focus-item" style="--m:${m.color}"><span class="owner-chip">${esc(m.name)} · focus</span>
      <textarea class="input focus-input autosize" rows="1" data-focus="${esc(m.id)}" placeholder="Primary focus or blocker...">${esc(focus[m.id] || '')}</textarea></label>`).join('')}</div>` : '';
  const cols = STATUSES.map((s) => {
    const cs = list.filter((i) => statusOf(i) === s);
    return `<section class="col" data-drop="${s}">
      <header class="col-head"><span class="dot dot-${slug(s)}"></span><h3>${s}</h3><span class="count">${cs.length}</span></header>
      <div class="col-body">${cs.map(boardCardHTML).join('') || '<div class="col-empty">Drop tasks here</div>'}</div>
      ${s === 'Open' ? boardAddHTML() : ''}
    </section>`;
  }).join('');
  return `${strip}<div class="board">${cols}</div>`;
}

function boardCardHTML(i) {
  const m = member(ownerOf(i));
  const pr = priorityOf(i);
  const note = i.body.trim().split('\n')[0];
  return `<div class="bcard ${i._pending ? 'is-pending' : ''} ${i.state === 'closed' ? 'is-done' : ''}" draggable="${!i._pending}" data-n="${i.number}" data-act="open" tabindex="0" role="button" aria-label="${esc(i.title)}">
    <div class="bcard-title">${esc(i.title)}</div>
    ${note ? `<div class="bcard-note">${esc(note)}</div>` : ''}
    <div class="bcard-meta">
      <span class="owner-chip" style="--m:${m?.color || '#8f99a6'}">${esc(m?.name || 'Unassigned')}</span>
      <span class="badge prio-${pr.toLowerCase()}">${pr}</span>
      ${tagChips(i)}
      ${i.comments ? `<span class="muted small icon-count">${ICON.comment} ${i.comments}</span>` : ''}
      ${i.number > 0 ? `<span class="muted small push-right">#${i.number}</span>` : ''}
    </div>
  </div>`;
}

function boardAddHTML() {
  const people = team().filter((m) => !m.pseudo);
  const def = S.prefs.activeTab !== 'all' ? S.prefs.activeTab : meId() || people[0]?.id;
  return `<form class="add-form board-add" data-owner="">
    <input class="input" type="text" name="title" required placeholder="+ Add a task..." aria-label="New task title" />
    <div class="row">
      <select class="input select-sm" name="owner" aria-label="Owner">${people.map((m) => `<option value="${esc(m.id)}" ${m.id === def ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <select class="input select-sm" name="priority" aria-label="Priority">${PRIORITIES.map((p) => `<option ${p === 'Medium' ? 'selected' : ''}>${p}</option>`).join('')}</select>
      <button type="submit" class="btn btn-sm">Add</button>
    </div>
  </form>`;
}

function buildSummary() {
  const wk = currentWeek();
  if (!wk) return 'No sprint week selected.';
  const proj = { ...FALLBACK_CONFIG.project, ...(S.config?.project || {}) };
  const focus = parseFocus(wk.m.description);
  const lines = [proj.summaryHeading, `Sprint Week Of: ${fmtMonday(wk.monday)}`, '-'.repeat(50)];
  visibleMembers().forEach((m) => {
    const ts = tasks().filter((i) => ownerOf(i) === m.id);
    const d = ts.filter((i) => i.state === 'closed').length;
    lines.push(`\n${m.name.toUpperCase()}${m.role ? ` (${m.role})` : ''} — ${d}/${ts.length} done`);
    if (focus[m.id]?.trim()) lines.push(`  Focus: ${focus[m.id].trim()}`);
    ts.forEach((i) => {
      const st = statusOf(i);
      const done = st === 'Done';
      lines.push(`  ${done ? '[x]' : '[ ]'} [${priorityOf(i)}] ${i.title}${!done && st !== 'Open' ? ` (${st})` : ''}`);
      const note = i.body.trim().replace(/\s*\n\s*/g, ' ');
      if (note) lines.push(`       Note: ${note}`);
    });
  });
  return lines.join('\n');
}

/* ================= app change requests ================= */
// Requests are issues in the data repo labelled `app-request` (no milestone, so they never
// show up as sprint tasks). Avi's agent works through them; see CLAUDE.md in the app repo.

const REQUEST_KINDS = [
  ['feature', 'Feature idea'],
  ['bug', 'Bug'],
  ['tweak', 'Small tweak'],
];
function requestKind(r) {
  const k = labelNames(r).find((n) => n.startsWith('kind:'))?.slice(5);
  return REQUEST_KINDS.find(([id]) => id === k) || REQUEST_KINDS[0];
}
function requestStatus(r) {
  if (r.state === 'closed') return r.state_reason === 'not_planned' ? 'Closed' : 'Shipped';
  return labelNames(r).includes('request:in-progress') ? 'In progress' : 'New';
}

function requestsHTML() {
  const list = S.requests
    .filter((r) => (S.reqFilter === 'open' ? r.state === 'open' : r.state === 'closed'))
    .sort((a, b) => b.number - a.number);
  const openCount = S.requests.filter((r) => r.state === 'open').length;
  const doneCount = S.requests.length - openCount;
  return `<section class="panel req-intro">
      <h2>Request a change to this app</h2>
      <p class="muted">Something broken, missing, or annoying in the tracker? Ask for it here. Avi's agent picks these up, posts updates in the comments, and marks each one <b>Shipped</b> when it's live.</p>
      <form class="req-form">
        <div class="req-form-row">
          <label class="field req-kind"><span class="eyebrow">Type</span><select class="input" name="kind">${REQUEST_KINDS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
          <label class="field req-title-field"><span class="eyebrow">What should change?</span><input class="input" type="text" name="title" required maxlength="200" placeholder="e.g. Show due dates on task cards" /></label>
        </div>
        <label class="field"><span class="eyebrow">Details (optional)</span><textarea class="input autosize" name="details" rows="3" placeholder="What you were trying to do, what happened, what you'd like instead. Links and examples help."></textarea></label>
        <div class="row"><button type="submit" class="btn btn-primary">Send request</button><span class="muted small">Posting as @${esc(S.user?.login || 'you')}</span></div>
      </form>
    </section>
    <section class="req-list-wrap">
      <div class="req-list-head">
        <h3>Requests</h3>
        <div class="seg" role="group" aria-label="Request filter">
          <button type="button" data-reqfilter="open" class="${S.reqFilter === 'open' ? 'is-active' : ''}">Open (${openCount})</button>
          <button type="button" data-reqfilter="closed" class="${S.reqFilter === 'closed' ? 'is-active' : ''}">Done (${doneCount})</button>
        </div>
      </div>
      <div class="req-list">${list.length ? list.map(requestCardHTML).join('') : `<div class="empty">${S.reqFilter === 'open' ? 'No open requests. Ask for something above.' : 'Nothing shipped yet.'}</div>`}</div>
    </section>`;
}

function requestCardHTML(r) {
  const [kindId, kindLabel] = requestKind(r);
  const st = requestStatus(r);
  const open = S.openComments.has(r.number);
  const mine = S.user?.login && r.author?.toLowerCase() === S.user.login.toLowerCase();
  return `<article class="req ${r.state === 'closed' ? 'is-closed' : ''}" data-n="${r.number}">
    <div class="req-top">
      <span class="badge kind-${kindId}">${kindLabel}</span>
      <h4 class="req-title">${esc(r.title)}</h4>
      <span class="chip req-st st-${slug(st)}">${st}</span>
    </div>
    ${r.body ? `<div class="req-body">${linkify(r.body)}</div>` : ''}
    <div class="task-foot">
      <span class="muted small">@${esc(r.author)} · ${esc(fmtTime(r.created_at))}</span>
      <button type="button" class="link-btn" data-act="comments" aria-expanded="${open}">${ICON.comment} ${r.comments} ${r.comments === 1 ? 'comment' : 'comments'}</button>
      ${r.html_url ? `<a class="issue-link" href="${esc(r.html_url)}" target="_blank" rel="noopener">#${r.number}</a>` : ''}
      ${mine && r.state === 'open' ? '<button type="button" class="link-btn push-right" data-act="withdraw">Withdraw</button>' : ''}
    </div>
    ${open ? commentsHTML(r.number) : ''}
  </article>`;
}

async function createRequest(form) {
  const title = form.elements.namedItem('title').value.trim();
  const details = form.elements.namedItem('details').value.trim();
  const kind = form.elements.namedItem('kind').value;
  if (!title) return;
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const { data } = await S.gh.createIssue({ title, body: details, labels: ['app-request', `kind:${kind}`] });
    S.requests.push(slimRequest(data));
    S.reqFilter = 'open';
    form.reset();
    document.activeElement?.blur();
    saveCache();
    renderFilters();
    renderBody();
    toast("Request sent. Avi's agent will pick it up.");
  } catch (e) {
    toast(`Couldn't send request: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function withdrawRequest(n) {
  const ok = await confirmDialog({ title: 'Withdraw this request?', body: 'It moves to Done as "Closed". You can reopen it on GitHub later.', ok: 'Withdraw' });
  if (!ok) return;
  await patchIssue(n, { state: 'closed', state_reason: 'not_planned' }, (x) => { x.state = 'closed'; x.state_reason = 'not_planned'; });
  renderFilters();
}

/* ================= task modal ================= */

function openTask(n) {
  if (!issueByN(n) || n < 0) return;
  S.modalN = n;
  S.notePreview = false;
  S.editingComment = null;
  renderModal();
  loadComments(n);
  setTimeout(() => $('#modalRoot .modal')?.focus(), 0);
}
function closeModal() {
  S.modalN = null;
  $('#modalRoot').innerHTML = '';
}
function renderModal() {
  const i = issueByN(S.modalN);
  if (!i || isRemoved(i)) return closeModal();
  const owner = ownerOf(i);
  const people = team().filter((m) => !m.pseudo);
  const st = statusOf(i);
  const pr = priorityOf(i);
  const done = st === 'Done';
  const om = member(owner);
  const opt = (act, val, on, label, cls = '') => `<button type="button" class="opt ${cls} ${on ? 'is-on' : ''}" data-act="${act}" data-val="${esc(val)}" aria-pressed="${on}">${label}</button>`;
  let ask = '';
  if (canAskForUpdates() && !done && owner !== meId() && om && !om.pseudo) {
    ask = om.github
      ? `<button type="button" class="btn btn-sm" data-act="ask-update" title="Posts a comment that @mentions ${esc(om.name)}; GitHub emails them.">${ICON.bell} Ask ${esc(om.name)} for an update</button>`
      : `<button type="button" class="btn btn-sm" disabled title="${esc(om.name)} has no GitHub username in config.json yet.">${ICON.bell} Ask ${esc(om.name)} for an update</button>`;
  }
  $('#modalRoot').innerHTML = `<div class="backdrop task-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-label="Task details" tabindex="-1" data-n="${i.number}">
    <div class="modal-head">
      <textarea class="input title-input autosize" rows="1" data-act="title" aria-label="Task title (click to edit)" placeholder="Task title" title="Click to edit the title">${esc(i.title)}</textarea>
      <button type="button" class="icon-btn" data-act="modal-close" aria-label="Close">✕</button>
    </div>
    <div class="modal-actions">
      ${done
        ? '<button type="button" class="btn btn-sm" data-act="reopen">↺ Reopen task</button>'
        : '<button type="button" class="btn btn-sm btn-ok" data-act="complete">✓ Mark complete</button>'}
      ${ask}
      <span class="spacer"></span>
      <button type="button" class="btn btn-danger-ghost btn-sm" data-act="remove">Delete task</button>
    </div>
    <div class="qa">
      <div class="qa-row"><span class="eyebrow">Pass to</span><div class="qa-opts">
        ${people.map((m) => opt('set-owner', m.id, m.id === owner, `<span class="dot" style="--m:${esc(m.color)}"></span>${esc(m.name)}`)).join('')}
        ${owner === 'unassigned' ? '<span class="opt is-on">Unassigned</span>' : ''}
      </div></div>
      <div class="qa-row"><span class="eyebrow">Priority</span><div class="qa-opts">
        ${PRIORITIES.map((p) => opt('set-priority', p, p === pr, p, p === pr ? `prio-${p.toLowerCase()}` : '')).join('')}
      </div></div>
      <div class="qa-row"><span class="eyebrow">Status</span><div class="qa-opts">
        ${STATUSES.map((x) => opt('set-status', x, x === st, x, x === st ? `status-${slug(x)}` : '')).join('')}
      </div></div>
    </div>
    <div class="modal-meta">
      <label class="field"><span class="eyebrow">Week</span><select class="input" data-act="week">
        ${weeks().map((w) => `<option value="${w.n}" ${w.n === i.milestone ? 'selected' : ''}>Week of ${esc(fmtMonday(w.monday))}</option>`).join('')}
      </select></label>
      <div class="field"><span class="eyebrow">Tags</span><div class="tag-edit">
        ${tagsOf(i).map((t) => `<span class="tag">${esc(t)}<button type="button" class="tag-x" data-act="untag" data-val="${esc(t)}" aria-label="Remove tag ${esc(t)}">×</button></span>`).join('')}
        <input class="tag-input" type="text" list="tagSuggest" data-act="tag-input" placeholder="Add a tag, press Enter" aria-label="Add a tag" maxlength="50" />
        <datalist id="tagSuggest">${(S.repoLabels || []).filter((l) => !SYSTEM_LABEL.test(l) && !labelNames(i).includes(l)).map((l) => `<option value="${esc(l)}"></option>`).join('')}</datalist>
      </div></div>
    </div>
    <div class="field">
      <div class="field-head"><span class="eyebrow">Notes <span class="eyebrow-note">Markdown supported</span></span>
        <div class="seg seg-sm" role="group" aria-label="Notes view">
          <button type="button" data-act="note-mode" data-val="write" class="${S.notePreview ? '' : 'is-active'}" aria-pressed="${!S.notePreview}">Write</button>
          <button type="button" data-act="note-mode" data-val="preview" class="${S.notePreview ? 'is-active' : ''}" aria-pressed="${S.notePreview}">Preview</button>
        </div>
      </div>
      ${S.notePreview
        ? `<div class="md" id="notePreview">${S.mdCache.has(S.previewText) ? S.mdCache.get(S.previewText) : '<span class="muted small">Rendering…</span>'}</div>`
        : `<textarea class="input autosize note-lg" rows="3" data-act="note" placeholder="Add notes, blockers, or progress updates... Markdown works: **bold**, - lists, - [ ] checklists, links.">${esc(i.body)}</textarea>`}
    </div>
    <div class="field"><span class="eyebrow">Comments</span>${commentsHTML(i.number)}</div>
    <div class="modal-foot">
      ${i.html_url ? `<a href="${esc(i.html_url)}" target="_blank" rel="noopener" class="link-btn">Open #${i.number} on GitHub ↗</a>` : '<span></span>'}
    </div>
  </div></div>`;
  $('#modalRoot').querySelectorAll('textarea.autosize').forEach(autosize);
  if (S.notePreview) renderNotePreview();
  if (!S.repoLabels) loadRepoLabels();
}

async function renderNotePreview() {
  const text = S.previewText;
  const box = () => $('#notePreview');
  if (!text.trim()) { if (box()) box().innerHTML = '<span class="muted small">Nothing to preview yet.</span>'; return; }
  if (!S.mdCache.has(text)) {
    try {
      const { data } = await S.gh.renderMarkdown(text);
      S.mdCache.set(text, data);
    } catch (e) {
      if (box()) box().innerHTML = `<span class="small err">Couldn't render the preview: ${esc(e.message)}</span>`;
      return;
    }
  }
  const el = box();
  if (!el || S.previewText !== text) return;
  el.innerHTML = S.mdCache.get(text);
  el.querySelectorAll('a[href]').forEach((a) => { if (!a.getAttribute('href').startsWith('#')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } });
}

function setNoteMode(mode) {
  const ta = $('#modalRoot [data-act=note]');
  const i = issueByN(S.modalN);
  if (!i) return;
  S.previewText = ta ? ta.value : i.body;
  S.notePreview = mode === 'preview';
  renderModal();
}

async function loadRepoLabels() {
  S.repoLabels = [];
  try {
    const { data } = await S.gh.labels();
    S.repoLabels = data.map((l) => l.name);
    const dl = $('#tagSuggest');
    const i = issueByN(S.modalN);
    if (dl && i) dl.innerHTML = S.repoLabels.filter((l) => !SYSTEM_LABEL.test(l) && !labelNames(i).includes(l)).map((l) => `<option value="${esc(l)}"></option>`).join('');
  } catch { /* suggestions are optional */ }
}

async function addTag(n, raw) {
  const i = issueByN(n);
  const name = (raw || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  if (!i || !name) return;
  if (SYSTEM_LABEL.test(name)) return toast('That name is reserved for the tracker’s own labels. Pick another tag.', 'error');
  if (labelNames(i).some((l) => l.toLowerCase() === name.toLowerCase())) return;
  let label = (S.repoLabels || []).find((l) => l.toLowerCase() === name.toLowerCase());
  if (!label) {
    try { await S.gh.createLabel({ name, color: 'c5cbd3', description: 'Tag added from the tracker' }); }
    catch (e) { if (e.status !== 422) return toast(`Couldn't create the tag: ${e.message}`, 'error'); }
    label = name;
    S.repoLabels?.push(name);
  }
  const labels = labelNames(i).concat(label);
  await patchIssue(n, { labels }, (x) => { x.labels = labels.map((l) => ({ name: l })); }, false);
  renderBody();
  if (S.modalN === n) { renderModal(); $('#modalRoot .tag-input')?.focus(); }
}

function removeTag(n, name) {
  const i = issueByN(n);
  if (!i) return;
  const labels = labelNames(i).filter((l) => l !== name);
  return patchIssue(n, { labels }, (x) => { x.labels = labels.map((l) => ({ name: l })); });
}

async function moveToWeek(n, ms) {
  const i = issueByN(n);
  const w = weeks().find((x) => x.n === ms);
  if (!i || !w || i.milestone === ms) return;
  const ok = await patchIssue(n, { milestone: ms }, (x) => { x.milestone = ms; });
  if (!ok) return;
  if (ms !== S.weekNo) {
    S.issues = S.issues.filter((x) => x.number !== n);
    closeModal();
    saveCache();
    renderBody();
  }
  toast(`Moved to the week of ${fmtMonday(w.monday)}.`);
}

async function saveCommentEdit(n, id, body) {
  const text = body.trim();
  if (!text) return;
  try {
    const { data } = await S.gh.updateComment(id, text);
    const c = S.comments.get(n);
    if (c) c.list = c.list.map((x) => (x.id === id ? slimComment(data) : x));
    S.editingComment = null;
    updateCommentLists(n);
  } catch (e) {
    toast(`Couldn't save the comment: ${e.message}`, 'error');
  }
}

async function deleteComment(n, id) {
  const ok = await confirmDialog({ title: 'Delete this comment?', body: 'It is removed from the task on GitHub too. This can’t be undone.', ok: 'Delete', danger: true });
  if (!ok) return;
  try {
    await S.gh.deleteComment(id);
    const c = S.comments.get(n);
    if (c) c.list = c.list.filter((x) => x.id !== id);
    const i = issueByN(n);
    if (i && c) i.comments = c.list.length;
    updateCommentLists(n);
    renderBody();
  } catch (e) {
    toast(`Couldn't delete the comment: ${e.message}`, 'error');
  }
}

function refreshViews(n) {
  renderBody();
  if (S.modalN === n && !isEditingIn('#modalRoot')) renderModal();
}

/* ================= comments ================= */

function updateCommentLists(n) {
  document.querySelectorAll(`[data-comments-for="${n}"]`).forEach((el) => { el.innerHTML = commentListHTML(n); });
}

async function loadComments(n, force = false) {
  if (S.comments.has(n) && !force) return;
  if (!S.comments.has(n)) S.comments.set(n, { loading: true, list: [] });
  updateCommentLists(n);
  try {
    const { data } = await S.gh.comments(n);
    S.comments.set(n, { list: data.map(slimComment) });
  } catch (e) {
    S.comments.set(n, { error: `Couldn't load comments: ${e.message}`, list: [] });
  }
  updateCommentLists(n);
}

function toggleComments(n) {
  if (S.openComments.has(n)) S.openComments.delete(n);
  else { S.openComments.add(n); loadComments(n); }
  renderBody();
}

function appendComment(n, data) {
  const c = S.comments.get(n) || { list: [] };
  c.list = [...(c.list || []), slimComment(data)];
  delete c.loading; delete c.error;
  S.comments.set(n, c);
  const i = issueByN(n);
  if (i) i.comments = c.list.length;
  updateCommentLists(n);
}

// config.json "admins": member ids who see "Ask for an update". Missing or empty means everyone.
function canAskForUpdates() {
  const admins = (S.config?.admins || []).map((a) => String(a).toLowerCase());
  return !admins.length || admins.includes(meId());
}

async function askForUpdate(n) {
  const i = issueByN(n);
  const m = i && member(ownerOf(i));
  if (!m?.github) return;
  const ok = await confirmDialog({
    title: `Ask ${m.name} for an update?`,
    body: `This posts a comment on the task that mentions @${m.github}. GitHub emails them and shows it in their notifications.`,
    ok: 'Send request',
  });
  if (!ok) return;
  const me = member(meId())?.name || `@${S.user?.login || 'a teammate'}`;
  try {
    const { data } = await S.gh.addComment(n, `@${m.github}, ${me} is asking for a progress update on this task. Reply here or update the task's notes when you can.`);
    appendComment(n, data);
    renderBody();
    toast(`Asked ${m.name} for an update.`);
  } catch (e) {
    toast(`Couldn't send the request: ${e.message}`, 'error');
  }
}

async function postComment(form) {
  const n = Number(form.dataset.n);
  const ta = form.elements.namedItem('body');
  const text = ta.value.trim();
  if (!text) return;
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const { data } = await S.gh.addComment(n, text);
    appendComment(n, data);
    ta.value = '';
    autosize(ta);
    ta.blur();
    renderBody();
  } catch (e) {
    toast(`Couldn't post comment: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ================= mutations ================= */

async function patchIssue(n, patch, mutate, rerender = true) {
  const i = issueByN(n);
  if (!i) return false;
  const before = JSON.parse(JSON.stringify(i));
  mutate(i);
  if (rerender) refreshViews(n);
  try {
    let res;
    try { res = await S.gh.updateIssue(n, patch); }
    catch (e) {
      // Assignee not in the org yet: keep the owner label, skip the assignment.
      if (e.status !== 422 || !patch.assignees) throw e;
      const { assignees, ...rest } = patch;
      res = await S.gh.updateIssue(n, rest);
    }
    const { data } = res;
    Object.assign(i, slimIssue(data));
    saveCache();
    if (rerender) refreshViews(n);
    return true;
  } catch (e) {
    Object.keys(i).forEach((k) => delete i[k]);
    Object.assign(i, before);
    refreshViews(n);
    toast(`Couldn't save to GitHub: ${e.message}`, 'error');
    return false;
  }
}

function setStatus(n, status) {
  const i = issueByN(n);
  if (!i || statusOf(i) === status) return;
  const labels = labelNames(i).filter((l) => !l.startsWith('status:'));
  if (status === 'In Progress') labels.push('status:in-progress');
  if (status === 'Blocked') labels.push('status:blocked');
  const patch = { labels };
  if (status === 'Done') Object.assign(patch, { state: 'closed', state_reason: 'completed' });
  else if (i.state === 'closed') Object.assign(patch, { state: 'open', state_reason: 'reopened' });
  return patchIssue(n, patch, (x) => {
    x.labels = labels.map((name) => ({ name }));
    if (patch.state) { x.state = patch.state; x.state_reason = patch.state_reason; }
  });
}

function setPriority(n, pr) {
  const i = issueByN(n);
  if (!i) return;
  const labels = labelNames(i).filter((l) => !l.startsWith('priority:')).concat(`priority:${pr.toLowerCase()}`);
  return patchIssue(n, { labels }, (x) => { x.labels = labels.map((name) => ({ name })); });
}

async function passTo(n, id) {
  const ok = await setOwner(n, id);
  if (ok) toast(`Passed to ${member(id)?.name || id}.`);
}

function setOwner(n, id) {
  const i = issueByN(n);
  if (!i || id === 'unassigned') return;
  const labels = labelNames(i).filter((l) => !l.startsWith('owner:')).concat(`owner:${id}`);
  const login = member(id)?.github;
  const patch = { labels };
  if (login) patch.assignees = [login];
  return patchIssue(n, patch, (x) => {
    x.labels = labels.map((name) => ({ name }));
    if (login) x.assignees = [{ login }];
  });
}

async function saveNote(n, value) {
  const i = issueByN(n);
  if (!i) return;
  const base = i.body;
  if (value === base) return;
  try {
    const { data } = await S.gh.getIssue(n);
    const remote = (data.body || '').replace(/\r\n/g, '\n');
    if (remote !== base && remote !== value) {
      const ok = await confirmDialog({
        title: 'Someone else edited this note',
        body: `While you were typing, the note on "${i.title}" changed to:\n\n${remote.slice(0, 400) || '(empty)'}\n\nReplace it with your version?`,
        ok: 'Use my version',
      });
      if (!ok) { Object.assign(i, slimIssue(data)); refreshViews(n); return; }
    }
  } catch {}
  await patchIssue(n, { body: value }, (x) => { x.body = value; }, false);
  renderBody();
}

function saveTitle(n, value) {
  const title = value.replace(/\s*\n\s*/g, ' ').trim();
  const i = issueByN(n);
  if (!i || !title || title === i.title) return;
  return patchIssue(n, { title }, (x) => { x.title = title; });
}

function removeTask(n) {
  const i = issueByN(n);
  if (!i || n < 0) return;
  if (S.modalN === n) closeModal();
  patchIssue(n, { state: 'closed', state_reason: 'not_planned' }, (x) => { x.state = 'closed'; x.state_reason = 'not_planned'; })
    .then((ok) => {
      if (ok) toast('Task removed.', { action: { label: 'Undo', fn: () => patchIssue(n, { state: 'open', state_reason: 'reopened' }, (x) => { x.state = 'open'; x.state_reason = 'reopened'; }) } });
    });
}

async function createTask(owner, title, priority) {
  if (!S.weekNo) return;
  const m = member(owner);
  const labels = [`owner:${owner}`, `priority:${priority.toLowerCase()}`];
  const tmp = { number: -Date.now(), title, body: '', state: 'open', state_reason: null, labels: labels.map((name) => ({ name })), assignees: [], comments: 0, html_url: '', updated_at: '', milestone: S.weekNo, _pending: true };
  S.issues.push(tmp);
  renderBody();
  const payload = { title, labels, milestone: S.weekNo };
  if (m?.github) payload.assignees = [m.github];
  try {
    let res;
    try { res = await S.gh.createIssue(payload); }
    catch (e) {
      if (e.status === 422 && payload.assignees) { delete payload.assignees; res = await S.gh.createIssue(payload); }
      else throw e;
    }
    const fresh = slimIssue(res.data);
    if (S.issues.some((x) => x !== tmp && x.number === fresh.number)) S.issues = S.issues.filter((x) => x !== tmp);
    else Object.assign(tmp, fresh);
    saveCache();
    renderBody();
    toast(`Added task for ${m?.name || owner}.`);
  } catch (e) {
    S.issues = S.issues.filter((x) => x !== tmp);
    renderBody();
    toast(`Couldn't add task: ${e.message}`, 'error');
  }
}

async function saveFocus(id, text) {
  const wk = currentWeek();
  if (!wk) return;
  try {
    const { data: fresh } = await S.gh.getMilestone(wk.n);
    const description = setFocusLine((fresh.description || '').replace(/\r\n/g, '\n'), id, text);
    const { data } = await S.gh.updateMilestone(wk.n, { description });
    S.milestones = S.milestones.map((m) => (m.number === wk.n ? slimMs(data) : m));
    saveCache();
    $('#summary').textContent = buildSummary();
  } catch (e) {
    toast(`Couldn't save weekly focus: ${e.message}`, 'error');
  }
}

async function loadIssues() {
  if (!S.weekNo) { S.issues = []; return; }
  const r = await S.gh.issues(S.weekNo);
  S.issues = r.data.filter((x) => !x.pull_request).map(slimIssue);
  S.issuesLoaded = true;
}

async function switchWeek(n) {
  S.weekNo = n;
  S.issues = [];
  S.openComments.clear();
  closeModal();
  update();
  $('#grid').innerHTML = '<div class="loading">Loading week…</div>';
  try { await loadIssues(); saveCache(); } catch (e) { toast(`Couldn't load that week: ${e.message}`, 'error'); }
  update();
}

async function createWeek(monday, description = '') {
  try {
    const { data } = await S.gh.createMilestone({ title: `Week of ${monday}`, due_on: `${monday}T12:00:00Z`, description });
    S.milestones.push(slimMs(data));
    await switchWeek(data.number);
    return data.number;
  } catch (e) {
    toast(`Couldn't create the week: ${e.message}`, 'error');
    return null;
  }
}

async function pushNextMonday() {
  const cur = currentWeek();
  if (!cur) return createWeek(nextMondayISO());
  const nextMonday = addDays(cur.monday, 7);
  const open = tasks().filter((i) => i.state === 'open' && !i._pending);
  const ok = await confirmDialog({
    title: `Push to the week of ${fmtMonday(nextMonday)}?`,
    body: `${open.length} open task${open.length === 1 ? '' : 's'} will move to next week, each with a "carried over" comment so the history stays in one place.\n\nDone tasks stay in this week. Weekly focus notes are copied over.`,
    ok: 'Push week',
  });
  if (!ok) return;
  try {
    let next = weeks().find((w) => w.monday === nextMonday);
    if (!next) {
      const { data } = await S.gh.createMilestone({ title: `Week of ${nextMonday}`, due_on: `${nextMonday}T12:00:00Z`, description: cur.m.description || '' });
      S.milestones.push(slimMs(data));
      next = { n: data.number, monday: nextMonday };
    }
    for (const [idx, i] of open.entries()) {
      toast(`Moving tasks… ${idx + 1} of ${open.length}`);
      await S.gh.updateIssue(i.number, { milestone: next.n });
      await S.gh.addComment(i.number, `Carried over from the week of ${fmtMonday(cur.monday)} to the week of ${fmtMonday(nextMonday)}.`);
    }
    S.comments.clear();
    await switchWeek(next.n);
    toast(`Pushed sprint forward to Monday, ${fmtMonday(nextMonday)}.`);
  } catch (e) {
    toast(`Push stopped partway: ${e.message}. Refreshing.`, 'error');
    sync({ force: true });
  }
}

function copySummary() {
  const text = buildSummary();
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('Monday check-in summary copied to clipboard.'); }
    catch { toast('Could not copy automatically. Select the text in the preview below.'); }
    ta.remove();
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('Monday check-in summary copied to clipboard.'), fallback);
  else fallback();
}

/* ================= sync ================= */

function parseConfig(text) {
  if (text == null) return null;
  try { return JSON.parse(text); }
  catch {
    toast('config.json in the data repo has a formatting error. Using the last good version.', 'error');
    return S.config;
  }
}

async function sync({ force = false } = {}) {
  if (S.syncing || !S.gh) return;
  if (!force && Date.now() - S.lastAttempt < 10_000) return;
  S.syncing = true;
  S.lastAttempt = Date.now();
  renderSync();
  try {
    const [msR, cfgR, rqR] = await Promise.all([S.gh.milestones(), S.gh.config(), S.gh.requests()]);
    let changed = false;
    if (!rqR.notModified) { S.requests = rqR.data.filter((x) => !x.pull_request).map(slimRequest); changed = true; }
    if (!cfgR.notModified) {
      const cfg = parseConfig(cfgR.data);
      if (JSON.stringify(cfg) !== JSON.stringify(S.config)) { S.config = cfg; changed = true; }
    }
    if (!msR.notModified) { S.milestones = msR.data.map(slimMs); changed = true; }
    const ws = weeks();
    if (!ws.some((w) => w.n === S.weekNo)) { S.weekNo = defaultWeek(ws); S.issues = []; changed = true; }
    if (S.weekNo) {
      const r = await S.gh.issues(S.weekNo);
      if (!r.notModified || changed || !S.issuesLoaded) {
        const pending = S.issues.filter((i) => i._pending);
        S.issues = r.data.filter((x) => !x.pull_request).map(slimIssue).concat(pending);
        changed = true;
      }
    } else S.issues = [];
    S.issuesLoaded = true;
    const watch = new Set([...S.openComments, ...(S.modalN ? [S.modalN] : [])]);
    for (const n of watch) {
      const i = issueByN(n);
      const c = S.comments.get(n);
      if (i && c && !c.loading && c.list.length !== i.comments) loadComments(n, true);
    }
    S.lastSync = Date.now();
    S.syncError = null;
    saveCache();
    if (changed) update();
  } catch (e) {
    if (e.status === 401) return signOut('Your GitHub token expired or was revoked. Create a new one to continue.');
    S.syncError = e.status === 403 && /rate limit/i.test(e.message) ? 'GitHub rate limit hit. Retrying soon.' : e.status === 0 ? 'Offline. Retrying soon.' : e.message;
  } finally {
    S.syncing = false;
    renderSync();
  }
}

/* ================= settings drawer ================= */

function swatchBtn(key, name, col, active) {
  return `<button type="button" class="preset ${active ? 'is-active' : ''}" data-s="preset" data-preset="${key}" aria-pressed="${active}">
    <span class="swatch" style="background:${safeColor(col.bg)}"><span style="background:${safeColor(col.surface)}"><i style="background:${safeColor(col.accent)}"></i><b style="background:${safeColor(col.text)}"></b></span></span>
    <span class="preset-name">${esc(name)}</span></button>`;
}
function presetsHTML() {
  const p = S.prefs;
  return Object.entries(P.PRESETS).map(([k, v]) => swatchBtn(k, v.name, v.colors, p.theme === k)).join('')
    + (p.custom ? swatchBtn('custom', 'Custom', { ...P.PRESETS.dim.colors, ...p.custom }, p.theme === 'custom') : '');
}
function contrastHTML(c) {
  const rows = [
    ['Text on cards', c.text, c.surface],
    ['Secondary text on cards', c.muted, c.surface],
    ['Text on page background', c.text, c.bg],
    ['Text on accent buttons', c.accentText, c.accent],
  ];
  const harsh = P.luminance(c.surface) < 0.2 && P.contrast(c.text, c.surface) > 15;
  return rows.map(([label, fg, bg]) => {
    const r = P.contrast(fg, bg);
    const ok = r >= 4.5;
    return `<div class="c-row ${ok ? 'ok' : 'bad'}"><span>${label}</span><span>${r.toFixed(1)}:1 ${ok ? '✓' : '⚠ hard to read'}</span></div>`;
  }).join('') + (harsh ? '<div class="c-row bad"><span>Very bright text on a dark background can cause glare. Try a softer text color.</span></div>' : '');
}
function rangeRow(label, key, min, max, step, value, fmt) {
  return `<label class="s-row"><span>${label} <b data-out="${key}">${fmt(value)}</b></span><input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-s="${key}" /></label>`;
}
const pctFmt = (v) => `${Math.round(v * 100)}%`;
const FMT = { fontScale: pctFmt, bgDim: pctFmt, cardOpacity: pctFmt, bgBlur: (v) => `${v}px` };

function settingsHTML() {
  const p = S.prefs;
  const c = P.themeColors(p);
  const bg = p.bg.enabled
    ? `<div class="bg-preview" id="bgPreview"></div>
       ${rangeRow('Dim', 'bgDim', 0, 0.9, 0.05, p.bg.dim, FMT.bgDim)}
       ${rangeRow('Blur', 'bgBlur', 0, 24, 1, p.bg.blur, FMT.bgBlur)}
       ${rangeRow('Card opacity', 'cardOpacity', 0.5, 1, 0.02, p.bg.cardOpacity, FMT.cardOpacity)}
       <div class="row"><label class="btn btn-sm">Replace image<input type="file" accept="image/*" data-s="bgFile" hidden /></label><button type="button" class="btn btn-sm btn-danger-ghost" data-s="bgRemove">Remove</button></div>`
    : `<label class="dropzone"><input type="file" accept="image/*" data-s="bgFile" hidden /><span class="strong">Choose an image</span><span class="muted small">Stays on this device. Large photos are resized.</span></label>`;
  return `
  <div class="drawer-head"><h2>Settings</h2><button type="button" class="icon-btn" data-s="close" aria-label="Close settings">✕</button></div>
  <div class="drawer-body">
    <section class="s-sec"><h3 class="eyebrow">Theme</h3><div class="presets" id="presets">${presetsHTML()}</div></section>
    <section class="s-sec"><h3 class="eyebrow">Customize colors</h3>
      <p class="muted small">Changing any color saves it as your Custom theme.</p>
      <div class="colors">${P.TOKENS.map(([k, label]) => `<label class="color-row"><input type="color" data-color="${k}" value="${c[k]}" /><span>${label}</span><code>${c[k]}</code></label>`).join('')}</div>
      <div class="contrast" id="contrastBox">${contrastHTML(c)}</div>
    </section>
    <section class="s-sec"><h3 class="eyebrow">Text & layout</h3>
      ${rangeRow('Text size', 'fontScale', 0.85, 1.3, 0.05, p.fontScale, FMT.fontScale)}
      <div class="s-row"><span>Density</span><div class="seg">${['comfortable', 'compact'].map((d) => `<button type="button" data-s="density" data-v="${d}" class="${p.density === d ? 'is-active' : ''}">${cap(d)}</button>`).join('')}</div></div>
    </section>
    <section class="s-sec"><h3 class="eyebrow">Background image</h3>${bg}</section>
    <section class="s-sec"><h3 class="eyebrow">Share a theme</h3>
      <div class="row"><button type="button" class="btn btn-sm" data-s="export">Export theme</button><label class="btn btn-sm">Import theme<input type="file" accept="application/json,.json" data-s="import" hidden /></label></div>
      <p class="muted small">Saves your colors and layout (not the background image) as a file you can send to teammates.</p>
    </section>
    <section class="s-sec"><h3 class="eyebrow">Account</h3>
      <div class="account">${S.user?.avatar ? `<img class="avatar lg" src="${esc(S.user.avatar)}" alt="" width="36" height="36" />` : ''}
        <div><b>@${esc(S.user?.login || '…')}</b><div class="muted small">Data: <a href="https://github.com/${esc(S.auth?.repo || '')}/issues" target="_blank" rel="noopener">${esc(S.auth?.repo || '')}</a></div></div></div>
      <button type="button" class="btn btn-sm btn-danger-ghost" data-s="signout">Sign out of this device</button>
    </section>
    <p class="muted small">Theme, layout and background are saved on this device only.</p>
  </div>`;
}

function openSettings() {
  $('#drawerRoot').innerHTML = `<div class="drawer-backdrop" data-s="close"></div><aside id="drawer" class="drawer" role="dialog" aria-modal="true" aria-label="Settings">${settingsHTML()}</aside>`;
  setBgPreview();
  requestAnimationFrame(() => $('#drawer')?.classList.add('open'));
}
function closeSettings() { $('#drawerRoot').innerHTML = ''; }
function rerenderDrawer() {
  const d = $('#drawer');
  if (!d) return;
  const scroll = $('.drawer-body', d)?.scrollTop || 0;
  d.innerHTML = settingsHTML();
  $('.drawer-body', d).scrollTop = scroll;
  setBgPreview();
}
function setBgPreview() {
  const el = $('#bgPreview');
  if (el && P.getBgUrl()) el.style.backgroundImage = `url("${P.getBgUrl()}")`;
}
async function commitPrefs(reloadBg = false) {
  P.savePrefs(S.prefs);
  P.applyTheme(S.prefs);
  await P.applyBackground(S.prefs, reloadBg);
}

async function settingsClick(e) {
  const el = e.target.closest('[data-s]');
  if (!el) return;
  switch (el.dataset.s) {
    case 'close': closeSettings(); break;
    case 'preset': S.prefs.theme = el.dataset.preset; await commitPrefs(); rerenderDrawer(); break;
    case 'density': S.prefs.density = el.dataset.v; await commitPrefs(); rerenderDrawer(); break;
    case 'bgRemove':
      await P.deleteBgImage().catch(() => {});
      S.prefs.bg.enabled = false;
      await commitPrefs();
      rerenderDrawer();
      break;
    case 'export': exportTheme(); break;
    case 'signout': signOut(); break;
  }
}

function settingsInput(e) {
  const t = e.target;
  if (t.dataset.color) {
    const c = { ...P.themeColors(S.prefs), [t.dataset.color]: t.value };
    S.prefs.custom = c;
    S.prefs.theme = 'custom';
    P.applyTheme(S.prefs);
    P.savePrefs(S.prefs);
    t.closest('.color-row').querySelector('code').textContent = t.value;
    $('#contrastBox').innerHTML = contrastHTML(c);
    $('#presets').innerHTML = presetsHTML();
    return;
  }
  const k = t.dataset.s;
  if (!(k in FMT)) return;
  const v = Number(t.value);
  if (k === 'fontScale') S.prefs.fontScale = v;
  if (k === 'bgDim') S.prefs.bg.dim = v;
  if (k === 'bgBlur') S.prefs.bg.blur = v;
  if (k === 'cardOpacity') S.prefs.bg.cardOpacity = v;
  const out = $(`[data-out="${k}"]`);
  if (out) out.textContent = FMT[k](v);
  P.applyTheme(S.prefs);
  P.savePrefs(S.prefs);
}

async function settingsChange(e) {
  const t = e.target;
  const file = t.files?.[0];
  if (!file) return;
  if (t.dataset.s === 'bgFile') {
    if (!file.type.startsWith('image/')) return toast('Pick an image file (JPG, PNG, WebP…).', 'error');
    try {
      const blob = await P.prepareImage(file);
      await P.saveBgImage(blob);
      S.prefs.bg.enabled = true;
      await commitPrefs(true);
      rerenderDrawer();
      toast('Background updated.');
    } catch (err) {
      toast(`Couldn't use that image: ${err.message}`, 'error');
    }
  }
  if (t.dataset.s === 'import') {
    try {
      const data = JSON.parse(await file.text());
      const colors = { ...P.themeColors(S.prefs) };
      let n = 0;
      for (const [k] of P.TOKENS) {
        if (/^#[0-9a-f]{6}$/i.test(data?.colors?.[k] || '')) { colors[k] = data.colors[k]; n++; }
      }
      if (!n) throw new Error('no colors found');
      S.prefs.custom = colors;
      S.prefs.theme = 'custom';
      if (typeof data.fontScale === 'number') S.prefs.fontScale = Math.min(1.3, Math.max(0.85, data.fontScale));
      if (['comfortable', 'compact'].includes(data.density)) S.prefs.density = data.density;
      await commitPrefs();
      rerenderDrawer();
      toast('Theme imported.');
    } catch (err) {
      toast(`That file isn't a tracker theme (${err.message}).`, 'error');
    }
  }
  t.value = '';
}

function exportTheme() {
  const p = S.prefs;
  const data = { type: 'rc-tracker-theme', version: 1, colors: P.themeColors(p), fontScale: p.fontScale, density: p.density };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tracker-theme.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ================= sign in / out ================= */

function loadAuth() {
  try {
    const a = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
    return a?.token ? a : null;
  } catch { return null; }
}

function signOut(msg) {
  if (S.auth) localStorage.removeItem(CACHE_PREFIX + S.auth.repo);
  localStorage.removeItem(AUTH_KEY);
  if (msg) sessionStorage.setItem(SIGNIN_MSG_KEY, msg);
  location.reload();
}

function renderSignIn() {
  const msg = sessionStorage.getItem(SIGNIN_MSG_KEY);
  sessionStorage.removeItem(SIGNIN_MSG_KEY);
  const [org, repoName] = DEFAULT_DATA_REPO.split('/');
  $('#app').innerHTML = `<div class="signin-wrap"><div class="panel signin">
    <div><span class="chip chip-accent">Weekly Team Tracker</span><h1>Connect to GitHub</h1>
    <p class="muted">The team's tasks live in a private GitHub repository. Connect once per device. It takes about two minutes.</p></div>
    ${msg ? `<div class="notice">${esc(msg)}</div>` : ''}
    <ol class="steps">
      <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener"><b>Open GitHub's "new token" page ↗</b></a> (sign in to GitHub first if asked).</li>
      <li><b>Token name:</b> <code>Team Tracker</code>. <b>Expiration:</b> 90 days. When it expires, you'll repeat these steps.</li>
      <li><b>Resource owner:</b> <code>${esc(org)}</code></li>
      <li><b>Repository access:</b> "Only select repositories" → <code>${esc(repoName)}</code></li>
      <li><b>Repository permissions:</b> set <b>Issues</b> to <i>Read and write</i> and <b>Contents</b> to <i>Read-only</i>. Leave everything else alone.</li>
      <li>Click <b>Generate token</b>, copy it, and paste it below.</li>
    </ol>
    <form id="signinForm" class="signin-form" autocomplete="off">
      <label class="field"><span class="eyebrow">Token</span><input class="input" type="password" name="token" required placeholder="github_pat_…" spellcheck="false" /></label>
      <details><summary class="muted small">Advanced</summary>
        <label class="field"><span class="eyebrow">Data repository</span><input class="input" type="text" name="repo" value="${esc(DEFAULT_DATA_REPO)}" spellcheck="false" /></label>
      </details>
      <div class="row"><button type="submit" class="btn btn-primary">Connect</button><span id="signinStatus" class="small muted"></span></div>
    </form>
    <p class="muted small">Your token stays in this browser and is only ever sent to api.github.com. Use "Sign out" in settings to remove it.</p>
  </div></div>`;
}

async function signIn(form) {
  const token = form.elements.namedItem('token').value.trim();
  const repo = (form.elements.namedItem('repo').value.trim() || DEFAULT_DATA_REPO)
    .replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const status = $('#signinStatus');
  const btn = form.querySelector('button[type=submit]');
  const fail = (m) => { status.textContent = ''; btn.disabled = false; $('.signin .notice')?.remove(); form.insertAdjacentHTML('beforebegin', `<div class="notice">${esc(m)}</div>`); };
  btn.disabled = true;
  status.textContent = 'Checking…';
  const gh = new GitHub(token, repo);
  try { await gh.user(); }
  catch (e) { return fail(e.status === 401 ? "GitHub didn't accept that token. Copy it again. It should start with github_pat_." : e.message); }
  try { await gh.repoInfo(); }
  catch (e) {
    return fail(e.status === 404 || e.status === 403
      ? `This token can't see ${repo}. Check that you chose ${repo.split('/')[0]} as the resource owner and selected ${repo.split('/')[1]}, and that you've accepted your invite to the organization. If the organization requires token approval, ask an admin to approve it.`
      : e.message);
  }
  try { await gh.req(`/repos/${repo}/issues?per_page=1`); }
  catch (e) { return fail(e.status === 403 || e.status === 404 ? 'The token can see the repo but not its issues. Set Issues to "Read and write" on the token.' : e.message); }
  localStorage.setItem(AUTH_KEY, JSON.stringify({ token, repo }));
  location.reload();
}

/* ================= events ================= */

function bindEvents() {
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('#confirmRoot')) return;
    if (t.closest('#drawerRoot')) return settingsClick(e);
    if (t.classList.contains('task-backdrop')) return closeModal();
    const el = t.closest('[data-act],[data-tab],[data-filter],[data-view],[data-reqfilter],[data-start-week],#pushBtn,#copyBtn,#settingsBtn,#refreshBtn');
    if (!el) {
      // Clicking a task row's empty space opens its actions popup.
      const row = t.closest('.task[data-n]');
      if (row && !t.closest('input,select,textarea,button,a,label,.comments')) openTask(Number(row.dataset.n));
      return;
    }
    if (el.dataset.tab) { S.prefs.activeTab = el.dataset.tab; P.savePrefs(S.prefs); renderBody(); return; }
    if (el.dataset.filter) { S.prefs.statusFilter = el.dataset.filter; P.savePrefs(S.prefs); renderFilters(); renderBody(); return; }
    if (el.dataset.reqfilter) { S.reqFilter = el.dataset.reqfilter; renderBody(); return; }
    if (el.dataset.view) { S.prefs.view = el.dataset.view; P.savePrefs(S.prefs); renderFilters(); renderBody(); return; }
    if (el.hasAttribute('data-start-week')) return createWeek(nextMondayISO());
    switch (el.id) {
      case 'pushBtn': return pushNextMonday();
      case 'copyBtn': return copySummary();
      case 'settingsBtn': return openSettings();
      case 'refreshBtn': return sync({ force: true });
    }
    const n = Number(el.closest('[data-n]')?.dataset.n);
    switch (el.dataset.act) {
      case 'open': return openTask(n);
      case 'comments': return toggleComments(n);
      case 'remove': return removeTask(n);
      case 'modal-close': return closeModal();
      case 'withdraw': return withdrawRequest(n);
      case 'complete': return setStatus(n, 'Done');
      case 'reopen': return setStatus(n, 'Open');
      case 'set-status': return el.getAttribute('aria-pressed') === 'true' ? null : setStatus(n, el.dataset.val);
      case 'set-priority': return el.getAttribute('aria-pressed') === 'true' ? null : setPriority(n, el.dataset.val);
      case 'set-owner': return el.getAttribute('aria-pressed') === 'true' ? null : passTo(n, el.dataset.val);
      case 'ask-update': return askForUpdate(n);
      case 'untag': return removeTag(n, el.dataset.val);
      case 'note-mode': return setNoteMode(el.dataset.val);
      case 'c-edit': S.editingComment = Number(el.dataset.cid); updateCommentLists(n); el.closest('.comment-list')?.querySelector(`.comment[data-cid="${el.dataset.cid}"] textarea`)?.focus(); document.querySelectorAll('.comment-edit textarea').forEach(autosize); return;
      case 'c-cancel': S.editingComment = null; return updateCommentLists(n);
      case 'c-save': return saveCommentEdit(n, Number(el.dataset.cid), el.closest('.comment-edit').querySelector('textarea').value);
      case 'c-del': return deleteComment(n, Number(el.dataset.cid));
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.closest('#drawerRoot')) return settingsChange(e);
    if (t.id === 'weekSelect') return switchWeek(Number(t.value));
    if (t.dataset.focus) return saveFocus(t.dataset.focus, t.value);
    const n = Number(t.closest('[data-n]')?.dataset.n);
    if (!n || n < 0) return;
    switch (t.dataset.act) {
      case 'toggle': return setStatus(n, t.checked ? 'Done' : 'Open');
      case 'status': return setStatus(n, t.value);
      case 'priority': return setPriority(n, t.value);
      case 'owner': return setOwner(n, t.value);
      case 'note': return saveNote(n, t.value);
      case 'title': return saveTitle(n, t.value);
      case 'week': return moveToWeek(n, Number(t.value));
      case 'tag-input': if ((S.repoLabels || []).includes(t.value)) addTag(n, t.value); return;
    }
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    e.preventDefault();
    if (f.id === 'signinForm') return signIn(f);
    if (f.classList.contains('comment-form')) return postComment(f);
    if (f.classList.contains('req-form')) return createRequest(f);
    if (f.classList.contains('add-form')) {
      const title = f.elements.namedItem('title').value.trim();
      if (!title) return;
      const owner = f.dataset.owner || f.elements.namedItem('owner')?.value;
      if (!owner) return toast('Add team members to config.json first.', 'error');
      f.elements.namedItem('title').value = ''; // before createTask re-renders, so the draft isn't carried over
      createTask(owner, title, f.elements.namedItem('priority').value);
    }
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.closest('#drawerRoot')) return settingsInput(e);
    if (t.id === 'search') { S.search = t.value; renderBody(); return; }
    if (t.classList.contains('autosize')) autosize(t);
  });

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'Escape') {
      if ($('#drawer')) return closeSettings();
      if (S.modalN) return closeModal();
    }
    if (e.key === 'Enter' && t.dataset?.act === 'tag-input') { e.preventDefault(); const n = Number(t.closest('[data-n]')?.dataset.n); const v = t.value; t.value = ''; return addTag(n, v); }
    if (e.key === 'Enter' && (t.dataset?.act === 'title' || t.dataset?.focus)) { e.preventDefault(); t.blur(); }
    // Enter on a new task's priority/owner dropdown adds the task, same as Enter in its title box.
    if (e.key === 'Enter' && t.tagName === 'SELECT' && t.closest('.add-form')) { e.preventDefault(); t.closest('.add-form').requestSubmit(); }
    if (e.key === 'Enter' && t.classList?.contains('bcard')) { e.preventDefault(); openTask(Number(t.dataset.n)); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && t.closest?.('.comment-form')) { e.preventDefault(); t.closest('.comment-form').requestSubmit(); }
  });

  // Render teammates' changes once you stop typing (delayed so a click in progress isn't swallowed).
  document.addEventListener('focusout', () => {
    setTimeout(() => { if (S.pendingRender && !isEditingIn('#grid')) renderBody(); }, 250);
  });

  // Board drag & drop
  document.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('.bcard');
    if (!c) return;
    e.dataTransfer.setData('text/plain', c.dataset.n);
    e.dataTransfer.effectAllowed = 'move';
    c.classList.add('dragging');
  });
  document.addEventListener('dragend', () => {
    document.querySelectorAll('.dragging,.drop-over').forEach((el) => el.classList.remove('dragging', 'drop-over'));
  });
  document.addEventListener('dragover', (e) => {
    const col = e.target.closest?.('[data-drop]');
    if (!col) return;
    e.preventDefault();
    document.querySelectorAll('.drop-over').forEach((el) => el !== col && el.classList.remove('drop-over'));
    col.classList.add('drop-over');
  });
  document.addEventListener('drop', (e) => {
    const col = e.target.closest?.('[data-drop]');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('drop-over');
    const n = Number(e.dataTransfer.getData('text/plain'));
    if (n > 0) setStatus(n, col.dataset.drop);
  });
}

/* ================= boot ================= */

async function boot() {
  P.applyTheme(S.prefs);
  P.applyBackground(S.prefs, true);
  bindEvents();
  const auth = loadAuth();
  if (!auth) return renderSignIn();
  S.auth = auth;
  S.gh = new GitHub(auth.token, auth.repo);
  renderShell();
  loadCache();
  update();
  try {
    const { data: u } = await S.gh.user();
    S.user = { login: u.login, avatar: u.avatar_url };
  } catch (e) {
    if (e.status === 401) return signOut('Your GitHub token expired or was revoked. Create a new one to continue.');
  }
  await sync({ force: true });
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, POLL_MS);
  setInterval(renderSync, 15_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
}

boot();
