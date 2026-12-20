// EnerLab Industrial — reloj virtual entero (ESP §4, PLAN §8, I-19, D-15, P-7).
// Módulo puro. Tiempo interno en segundos enteros desde el inicio; zona fija -05:00 (America/Lima).

export const LIMA_OFFSET_S = -5 * 3600;
export const ALLOWED_STEPS_S = Object.freeze([1, 2, 5, 10]);
export const ALLOWED_SPEEDS = Object.freeze([1, 60, 360, 1440, 10080]);
export const DEMAND_WINDOW_S = 900; // 15 minutos

/**
 * Parsea fecha ISO 8601 con desplazamiento -05:00 a segundos Unix enteros.
 * Ejemplo: "2026-03-02T00:00:00-05:00".
 */
export function parseIsoLima_s(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?-05:00$/.exec(iso);
  if (!m) throw new Error(`Fecha ISO -05:00 inválida: ${iso}`);
  const [, y, mo, d, h, mi, s = '0'] = m;
  const utcMs = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  // Como la hora local es UTC-5, el instante UTC es local + 5h
  return Math.floor(utcMs / 1000) - LIMA_OFFSET_S;
}

/**
 * Descompone un instante Unix [s] en componentes de calendario en zona fija -05:00,
 * independiente de la zona horaria del navegador o sistema operativo (I-19).
 */
export function limaParts(epoch_s) {
  const d = new Date((epoch_s + LIMA_OFFSET_S) * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  const dayOfWeek = d.getUTCDay(); // 0=domingo, 1=lunes ... 6=sábado
  const secOfDay = hour * 3600 + minute * 60 + second;
  const dayType = dayOfWeek === 0 ? 'domingo' : dayOfWeek === 6 ? 'sabado' : 'laborable';
  return { year, month, day, hour, minute, second, dayOfWeek, dayType, secOfDay };
}

const p2 = (n) => String(n).padStart(2, '0');

/** Formatea instante Unix [s] en ISO 8601 fijo -05:00. */
export function formatIsoLima(epoch_s) {
  const p = limaParts(epoch_s);
  return `${p.year}-${p2(p.month)}-${p2(p.day)}T${p2(p.hour)}:${p2(p.minute)}:${p2(p.second)}-05:00`;
}

/** Próximo límite de ventana de 15 min estrictamente posterior a `epoch_s`. */
export function nextDemandBoundary_s(epoch_s) {
  return (Math.floor(epoch_s / DEMAND_WINDOW_S) + 1) * DEMAND_WINDOW_S;
}

/**
 * Crea un reloj virtual determinista con estado entero.
 * La velocidad SOLO controla cuánto tiempo simulado se consume por tiempo real;
 * jamás modifica el paso eléctrico `step_s` (garantiza T03).
 */
export function createClock({ startIso = '2026-03-02T00:00:00-05:00', step_s = 10, duration_s = 86400, speed = 1 } = {}) {
  if (!ALLOWED_STEPS_S.includes(step_s)) throw new Error(`Paso no permitido: ${step_s}`);
  const startEpoch_s = parseIsoLima_s(startIso);
  return {
    startIso,
    startEpoch_s,
    step_s,
    duration_s,
    speed,
    paused: false,
    t_s: 0, // tiempo simulado entero transcurrido [s]
    budget_s: 0, // presupuesto acumulado de avance en tiempo real [s simulados]
  };
}

/**
 * Calcula el siguiente instante entero `tNext` respetando:
 * - la rejilla fija `step_s` (alineada a múltiplos de `step_s`)
 * - subpasos de 1 s si `inTransient` es verdadero (arranques, I-06)
 * - límite de ventana de 15 min alineada al reloj virtual
 * - lista de instantes exactos de eventos/maniobras/temporizadores `splitPoints_s` (P-7)
 * - horizonte máximo `maxT_s`
 */
export function computeNextTime_s(clock, { maxT_s = clock.duration_s, splitPoints_s = [], inTransient = false } = {}) {
  const t = clock.t_s;
  if (t >= maxT_s) return t;
  const baseStep = inTransient ? 1 : clock.step_s;
  // Siguiente punto de la rejilla alineada a baseStep
  let tNext = Math.floor(t / baseStep + 1) * baseStep;
  // Límite de ventana de 15 min alineado al reloj virtual
  const winLimit = nextDemandBoundary_s(clock.startEpoch_s + t) - clock.startEpoch_s;
  if (winLimit > t && winLimit < tNext) tNext = winLimit;
  // Puntos de división explícitos (comandos, eventos, fin de arranque, fin de retardo/dwell)
  for (const sp of splitPoints_s) {
    if (Number.isFinite(sp) && sp > t && sp < tNext) tNext = Math.ceil(sp);
  }
  if (tNext > maxT_s) tNext = maxT_s;
  return Math.max(t + 1, tNext);
}
