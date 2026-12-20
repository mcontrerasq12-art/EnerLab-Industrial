// EnerLab Industrial — gestión de tema claro/oscuro y preferencias locales pequeñas (localStorage).

const THEME_KEY = 'enerlab.theme';
const SIDEBAR_KEY = 'enerlab.sidebarCollapsed';
const GROUP_KEY = 'enerlab.estudiante.work.v1';

export function getSavedTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem(THEME_KEY, t); } catch { /* ignore */ }
  return t;
}

export function getSidebarCollapsed() {
  try { return localStorage.getItem(SIDEBAR_KEY) === '1'; } catch { return false; }
}

export function setSidebarCollapsed(collapsed) {
  try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ }
}

export function getGroupInfo() {
  try {
    const saved = JSON.parse(localStorage.getItem(GROUP_KEY) ?? '{}');
    return { workMode: saved.workMode === 'grupal' ? 'grupal' : 'individual',
      alias: typeof saved.alias === 'string' ? saved.alias.slice(0,32) : '' };
  } catch { return { workMode: 'individual', alias: '' }; }
}

export function saveGroupInfo(info) {
  try { localStorage.setItem(GROUP_KEY, JSON.stringify(info)); } catch { /* ignore */ }
}


