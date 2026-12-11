// Per-device preferences: theme, layout, background image, view state.
// Small settings live in localStorage; the background image lives in IndexedDB.

const PREFS_KEY = 'rc_prefs_v1';
const VARS_KEY = 'rc_theme_vars';

export const TOKENS = [
  ['bg', 'Page background'],
  ['surface', 'Cards'],
  ['surface2', 'Inputs & inner cards'],
  ['border', 'Borders'],
  ['text', 'Text'],
  ['muted', 'Secondary text'],
  ['accent', 'Accent'],
  ['accentText', 'Text on accent'],
  ['danger', 'High priority / danger'],
  ['warn', 'Medium priority / warning'],
  ['ok', 'Done / success'],
];

export const PRESETS = {
  dim: {
    name: 'Dim',
    colors: { bg: '#1f2329', surface: '#272c34', surface2: '#2f353e', border: '#3c434e', text: '#cdd3dc', muted: '#8f99a6', accent: '#7aa2f7', accentText: '#11151c', danger: '#e5737a', warn: '#d9b45a', ok: '#6fbf8a' },
  },
  light: {
    name: 'Light',
    colors: { bg: '#f3f4f6', surface: '#ffffff', surface2: '#f7f8fa', border: '#dde1e7', text: '#1f2733', muted: '#5d6876', accent: '#2f62d9', accentText: '#ffffff', danger: '#c23b44', warn: '#9a6200', ok: '#23834a' },
  },
  paper: {
    name: 'Paper',
    colors: { bg: '#efe9dd', surface: '#faf6ee', surface2: '#f2ecdf', border: '#dbd0bd', text: '#3a3027', muted: '#6f6253', accent: '#9c4f2b', accentText: '#fffaf2', danger: '#b23a3a', warn: '#8a5c0c', ok: '#3f7a3a' },
  },
  midnight: {
    name: 'Midnight',
    colors: { bg: '#0d1424', surface: '#141d31', surface2: '#1a253c', border: '#2a3653', text: '#c4cede', muted: '#8391a8', accent: '#6aaef0', accentText: '#0b1220', danger: '#ec7f86', warn: '#e0b860', ok: '#69c08e' },
  },
  dark: {
    name: 'Dark',
    colors: { bg: '#111317', surface: '#181b20', surface2: '#1f2329', border: '#2c3139', text: '#d4d8de', muted: '#8b929c', accent: '#6ab0de', accentText: '#0c0f13', danger: '#e5737a', warn: '#d9b45a', ok: '#6fbf8a' },
  },
  contrast: {
    name: 'High contrast',
    colors: { bg: '#000000', surface: '#0b0b0b', surface2: '#161616', border: '#8a8a8a', text: '#ffffff', muted: '#d6d6d6', accent: '#ffd400', accentText: '#000000', danger: '#ff6b6b', warn: '#ffd400', ok: '#5dff8f' },
  },
};

export const DEFAULT_PREFS = {
  theme: 'dim',
  custom: null,
  fontScale: 1,
  density: 'comfortable',
  bg: { enabled: false, dim: 0.45, blur: 0, cardOpacity: 0.88 },
  view: 'cards',
  activeTab: 'all',
  statusFilter: 'all',
};

export function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...DEFAULT_PREFS, ...p, bg: { ...DEFAULT_PREFS.bg, ...(p.bg || {}) } };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_PREFS));
  }
}

export function savePrefs(p) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch {}
}

export function themeColors(p) {
  if (p.theme === 'custom' && p.custom) return { ...PRESETS.dim.colors, ...p.custom };
  return (PRESETS[p.theme] || PRESETS.dim).colors;
}

const cssName = (k) => '--' + k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

export function applyTheme(p) {
  const c = themeColors(p);
  const vars = {};
  for (const [k] of TOKENS) vars[cssName(k)] = c[k];
  vars['--font-scale'] = String(p.fontScale);
  vars['--density'] = p.density === 'compact' ? '0.72' : '1';
  vars['--card-alpha'] = p.bg.enabled ? Math.round(p.bg.cardOpacity * 100) + '%' : '100%';
  vars['--shade'] = p.bg.enabled ? String(p.bg.dim) : '1';
  vars['--bg-blur'] = (p.bg.enabled ? p.bg.blur : 0) + 'px';
  vars['--scheme'] = luminance(c.bg) < 0.4 ? 'dark' : 'light';
  const root = document.documentElement;
  for (const k in vars) root.style.setProperty(k, vars[k]);
  root.style.colorScheme = vars['--scheme'];
  try { localStorage.setItem(VARS_KEY, JSON.stringify(vars)); } catch {}
}

// ---------- contrast (WCAG) ----------
export function luminance(hex) {
  const n = String(hex).replace('#', '');
  const full = n.length === 3 ? n.split('').map((x) => x + x).join('') : n;
  const ch = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------- background image (IndexedDB) ----------
function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('rc_tracker', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function kv(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
  });
}

export const saveBgImage = (blob) => kv('readwrite', (s) => s.put(blob, 'bgImage'));
export const loadBgImage = () => kv('readonly', (s) => s.get('bgImage'));
export const deleteBgImage = () => kv('readwrite', (s) => s.delete('bgImage'));

let bgUrl = null;
export const getBgUrl = () => bgUrl;

export async function applyBackground(p, reload = false) {
  const el = document.getElementById('bgImage');
  const root = document.documentElement;
  if (!p.bg.enabled) {
    if (el) el.style.backgroundImage = '';
    root.classList.remove('has-bg');
    return;
  }
  if (reload || !bgUrl) {
    const blob = await loadBgImage().catch(() => null);
    if (!blob) {
      root.classList.remove('has-bg');
      return;
    }
    if (bgUrl) URL.revokeObjectURL(bgUrl);
    bgUrl = URL.createObjectURL(blob);
  }
  if (el) el.style.backgroundImage = `url("${bgUrl}")`;
  root.classList.add('has-bg');
}

// Shrinks very large photos so they load fast and don't eat storage.
export async function prepareImage(file) {
  const MAX = 2560;
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { return file; }
  const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size < 6e6) { bmp.close?.(); return file; }
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * scale);
  cv.height = Math.round(bmp.height * scale);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close?.();
  return new Promise((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error('resize failed'))), 'image/jpeg', 0.88));
}
