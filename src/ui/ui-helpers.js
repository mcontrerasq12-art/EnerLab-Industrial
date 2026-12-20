// EnerLab Industrial — utilidades visuales puras (escape HTML y clases de badges; cero cálculos).

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function loadingBadgeClass(cls) {
  if (cls === 'sobrecarga') return 'badge-danger';
  if (cls === 'aviso') return 'badge-warn';
  if (cls === 'normal') return 'badge-ok';
  return 'badge-off';
}

export function voltageBadgeClass(cond) {
  if (cond === 'subtension-severa') return 'badge-danger';
  if (cond === 'subtension' || cond === 'sobretension') return 'badge-warn';
  if (cond === 'normal') return 'badge-ok';
  return 'badge-off';
}

export function breakerBadgeClass(state) {
  if (state === 'cerrado') return 'badge-ok';
  if (state === 'disparado') return 'badge-danger';
  return 'badge-off';
}

export function alarmBadgeClass(state, severity) {
  if (state === 'normal') return 'badge-off';
  if (severity === 'critica') return 'badge-danger';
  if (severity === 'aviso') return 'badge-warn';
  return 'badge-info';
}

export function barFillClass(pct, warnPct = 90, overPct = 100) {
  if (pct > overPct) return 'danger';
  if (pct >= warnPct) return 'warn';
  return '';
}

export function clampBarWidth(pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0) return 0;
  return Math.min(100, pct);
}
