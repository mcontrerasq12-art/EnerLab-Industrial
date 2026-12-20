// EnerLab Industrial — menú lateral plegable de navegación (H3 + H4 + H5).

import { APP_SUBTITLE, APP_TITLE } from '../format/labels.js';
import { esc } from './ui-helpers.js';

const NAV_ITEMS = [
  { id: 'home', label: 'Plantas (Inicio)', icon: '⌂' },
  { id: 'dashboard', label: 'Dashboard', icon: '◈' },
  { id: 'one-line', label: 'Diagrama unifilar', icon: '⏚' },
  { id: 'meters', label: 'Analizadores (7)', icon: '◎' },
  { id: 'processes', label: 'Procesos y banco', icon: '⚙' },
  { id: 'energy', label: 'Energía y costos', icon: '⚡' },
  { id: 'history', label: 'Históricos y archivos', icon: '◷' },
  { id: 'alarms', label: 'Alarmas y eventos', icon: '△' },
  { id: 'challenges', label: 'Retos y evaluación', icon: '⚑' },

  { id: 'fundamentals', label: 'Fundamentos', icon: '∑' },
];

export function renderSidebar({ route, activeAlarms = 0, collapsed = false }) {
  const items = NAV_ITEMS.map((item) => {
    const active = route === item.id ? 'active' : '';
    const badge = item.id === 'alarms' && activeAlarms > 0 ? `<span class="nav-badge">${activeAlarms}</span>` : '';
    return `<button type="button" class="nav-item ${active}" data-nav="${item.id}" title="${esc(item.label)}" aria-current="${route === item.id ? 'page' : 'false'}">
      <span class="nav-icon" aria-hidden="true">${item.icon}</span>
      <span class="nav-label">${esc(item.label)}</span>
      ${badge}
    </button>`;
  }).join('');

  return `
    <div class="sidebar-brand">
      <span class="brand-mark" aria-hidden="true">EL</span>
      <div class="brand-text">
        <div class="brand-title">${esc(APP_TITLE)}</div>
        <div class="brand-sub">${esc(APP_SUBTITLE)}</div>
      </div>
    </div>

    <nav class="sidebar-nav" aria-label="Navegación principal">${items}</nav>

    <div class="sidebar-footer">
      <button type="button" class="nav-item" data-action="toggle-sidebar" title="${collapsed ? 'Expandir menú' : 'Plegar menú'}">
        <span class="nav-icon" aria-hidden="true">${collapsed ? '»' : '«'}</span>
        <span class="nav-label">Plegar menú</span>
      </button>
      <div class="sidebar-meta text-xs muted" style="padding:2px 10px">Motor v1.0.0</div>
    </div>
  `;
}
