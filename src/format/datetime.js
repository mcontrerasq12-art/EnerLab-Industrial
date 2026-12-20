// EnerLab Industrial — formateo regional de fechas y horas virtuales (ESP §5, I-19).
// Fecha DD/MM/AAAA, hora 24 h HH:mm:ss, desplazamiento fijo -05:00 (America/Lima).

import { limaParts } from '../core/clock.js';

const p2 = (n) => String(n).padStart(2, '0');

const DAY_NAMES = Object.freeze(['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']);

/** Formatea epoch_s en "DD/MM/AAAA". */
export function formatDateLima(epoch_s) {
  const p = limaParts(epoch_s);
  return `${p2(p.day)}/${p2(p.month)}/${p.year}`;
}

/** Formatea epoch_s en "HH:mm:ss" (24 h). */
export function formatTimeLima(epoch_s) {
  const p = limaParts(epoch_s);
  return `${p2(p.hour)}:${p2(p.minute)}:${p2(p.second)}`;
}

/** Formatea epoch_s en "Lun DD/MM/AAAA HH:mm:ss". */
export function formatDateTimeLima(epoch_s, { withDay = false } = {}) {
  const p = limaParts(epoch_s);
  const base = `${p2(p.day)}/${p2(p.month)}/${p.year} ${p2(p.hour)}:${p2(p.minute)}:${p2(p.second)}`;
  return withDay ? `${DAY_NAMES[p.dayOfWeek]} ${base}` : base;
}

/** Formatea una duración en segundos enteros como "HH:mm:ss" o "X d HH:mm". */
export function formatDuration(total_s) {
  const s = Math.max(0, Math.floor(total_s));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d} d ${p2(h)}:${p2(m)}:${p2(sec)}`;
  return `${p2(h)}:${p2(m)}:${p2(sec)}`;
}
