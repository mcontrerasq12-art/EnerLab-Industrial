// EnerLab Industrial — constantes, unidades y aritmética compleja mínima.
// Módulo puro: sin DOM ni almacenamiento.

export const SQRT3 = Math.sqrt(3);

/** Número complejo inmutable {re, im}. */
export const c = (re, im = 0) => ({ re, im });
export const C0 = Object.freeze(c(0, 0));
export const cadd = (a, b) => c(a.re + b.re, a.im + b.im);
export const csub = (a, b) => c(a.re - b.re, a.im - b.im);
export const cmul = (a, b) => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const cconj = (a) => c(a.re, -a.im);
export const cabs = (a) => Math.hypot(a.re, a.im);
export const cscale = (a, k) => c(a.re * k, a.im * k);
export const cdiv = (a, b) => {
  const d = b.re * b.re + b.im * b.im;
  return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const cangleDeg = (a) => (Math.atan2(a.im, a.re) * 180) / Math.PI;
export const cfinite = (a) => Number.isFinite(a.re) && Number.isFinite(a.im);

/** tan(arccos(fp)) para 0 < fp <= 1. */
export const tanPhi = (pf) => Math.sqrt(1 - pf * pf) / pf;

/** Códigos de valores no definidos (P-3). */
export const ND = Object.freeze({
  SIN_TENSION: 'sin-tension', // magnitud indefinida porque el punto está desenergizado (f, FP)
  INDETERMINADO: 'indeterminado', // cociente 0/0 con el punto energizado (FP con S = 0, rendimiento con P = 0)
  NO_CONVERGENTE: 'no-convergente', // el flujo no convergió: no hay resultado válido
  NO_MODELADO: 'no-modelado', // magnitud fuera del alcance del modelo actual (THD, desequilibrio)
  NO_APLICA: 'no-aplica', // parámetro inexistente para el equipo (rendimiento de cargas agregadas)
  SIN_VENTANA: 'sin-ventana-15m', // todavía no se completa una ventana alineada de 15 min (A.6)
});

/** Umbral numérico para considerar cero una potencia [kVA] o reactiva [kvar]. */
export const EPS_POWER = 1e-9;
