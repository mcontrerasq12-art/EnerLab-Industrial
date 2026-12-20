// EnerLab Industrial — formateo numérico regional en español (ESP §5, I-18).
// Coma decimal (,), espacio no separable (\u00A0) como separador de miles, jamás punto de miles.
// Nunca realiza cálculos de ingeniería; solo presenta los números entregados por el motor.

export const NBSP = '\u00A0';

const ND_LABELS = Object.freeze({
  'sin-tension': 'N/D (sin tensión)',
  indeterminado: 'N/D (indeterminado)',
  'no-convergente': 'N/D (no convergente)',
  'no-modelado': 'N/D (no modelado)',
  'no-aplica': 'N/D (no aplica)',
  'sin-ventana-15m': 'Sin determinar (< 15 min)',
});

const ND_SHORT = Object.freeze({
  'sin-tension': 'N/D',
  indeterminado: 'N/D',
  'no-convergente': 'N/D',
  'no-modelado': 'N/D',
  'no-aplica': 'N/A',
  'sin-ventana-15m': 'Pend. 15 min',
});

/** Devuelve la etiqueta legible de un valor no definido (P-3). */
export function formatND(code, { short = false } = {}) {
  if (!code) return 'N/D';
  return (short ? ND_SHORT[code] : ND_LABELS[code]) ?? `N/D (${code})`;
}

/**
 * Formatea un número finito con coma decimal y espacio no separable como separador de miles.
 * @param {number|null|undefined} value
 * @param {number} [decimals=2]
 * @param {object} [opts] { ndCode, shortNd, unit, grouped=true, signed=false }
 */
export function formatNumber(value, decimals = 2, opts = {}) {
  const { ndCode = null, shortNd = false, unit = '', grouped = true, signed = false } = opts;
  if (value === null || value === undefined || typeof value !== 'number' || !Number.isFinite(value)) {
    return formatND(ndCode, { short: shortNd });
  }
  const neg = value < 0 && Math.abs(value) >= 0.5 * 10 ** -decimals;
  const abs = Math.abs(value);
  const fixed = abs.toFixed(decimals);
  const [intPart, decPart] = fixed.split('.');
  const intGrouped = grouped ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP) : intPart;
  const sign = neg ? '−' : signed && abs > 0 ? '+' : '';
  const body = decPart !== undefined ? `${sign}${intGrouped},${decPart}` : `${sign}${intGrouped}`;
  return unit ? `${body}${NBSP}${unit}` : body;
}

/** Formatea un factor de potencia con 2 decimales por defecto (A.3), tipo o causa N/D. */
export function formatPF(pf, pfType, ndCode = null, decimals = 2) {
  if (pf === null || pf === undefined || !Number.isFinite(pf)) return formatND(ndCode);
  const num = formatNumber(pf, decimals, { grouped: false });
  if (pfType === 'ind') return `${num}${NBSP}ind.`;
  if (pfType === 'cap') return `${num}${NBSP}cap.`;
  return num;
}

/** Formatea monto económico en soles (S/) con 2 decimales y espacio de miles. */
export function formatCurrency(value, { ndCode = null, currency = 'S/' } = {}) {
  if (value === null || value === undefined || typeof value !== 'number' || !Number.isFinite(value)) {
    return formatND(ndCode);
  }
  return `${currency}${NBSP}${formatNumber(value, 2)}`;
}

/** Formatea porcentaje (p. ej. cargabilidad). */
export function formatPercent(value, decimals = 1, ndCode = null) {
  return formatNumber(value, decimals, { ndCode, unit: '%' });
}

/** Formatea tensión en V o kV según magnitud nominal. */
export function formatVoltage(vLL_V, { side = 'BT', ndCode = null } = {}) {
  if (vLL_V === null || vLL_V === undefined || !Number.isFinite(vLL_V)) return formatND(ndCode);
  if (side === 'MT') return formatNumber(vLL_V / 1000, 2, { unit: 'kV' });
  return formatNumber(vLL_V, 1, { unit: 'V' });
}

/**
 * Formatea un número para campos editables usando coma decimal y sin separador de miles,
 * preservando toda la precisión numérica cuando `decimals` es `null`.
 */
export function formatEditableDecimal(value, decimals = null) {
  if (value === null || value === undefined || typeof value !== 'number' || !Number.isFinite(value)) return '';
  const raw = decimals === null ? String(value) : value.toFixed(decimals);
  return raw.replace('.', ',');
}

/**
 * Parsea un campo numérico ingresado por el usuario aceptando coma decimal (estándar del aplicativo),
 * signo menos ASCII o Unicode (−) y espacios de miles opcionales. Devuelve NaN si es inválido.
 */
export function parseLocalizedNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const cleaned = raw
    .trim()
    .replace(/[\s\u00A0]/g, '')
    .replace(/−/g, '-')
    .replace(/,/g, '.');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}
