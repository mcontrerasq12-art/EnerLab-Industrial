// EnerLab Industrial — modelos de carga (ESP §4 "Cargas"). Módulo puro.
// Resultados en kW / kvar. Q > 0 inductivo.

import { SQRT3, tanPhi } from './units.js';

/** Parámetros nominales derivados de un motor. */
export function motorRated(load) {
  const pin = load.pn_kW / load.etaN; // potencia eléctrica absorbida nominal [kW]
  const qn = pin * tanPhi(load.pfN); // Qn = (Pn/ηn)·tan(arccos FPn) [kvar]
  const lossN = pin - load.pn_kW; // pérdidas nominales [kW]
  const p0 = load.p0Factor * lossN; // P0 en vacío [kW]
  const q0 = load.q0Factor * qn; // Q0 en vacío [kvar]
  return { pin, qn, lossN, p0, q0 };
}

/**
 * Motor energizado en marcha con factor mecánico x ∈ [0, 1].
 * P_abs = Pn·x + P0 + (Pn/ηn − Pn − P0)·x² ; Q = Q0 + (Qn − Q0)·x²
 */
export function motorPQ(load, x) {
  const r = motorRated(load);
  return {
    p_kW: load.pn_kW * x + r.p0 + (r.lossN - r.p0) * x * x,
    q_kvar: r.q0 + (r.qn - r.q0) * x * x,
    pmec_kW: load.pn_kW * x,
  };
}

/** Corriente nominal del motor a la tensión nominal de la barra [A]. */
export function motorRatedCurrent_A(load, vNomLL_V) {
  return (motorRated(load).pin * 1000) / (SQRT3 * vNomLL_V * load.pfN);
}

/**
 * Demanda durante el arranque (P-5, T-07): impedancia constante equivalente a
 * k·In con factor de potencia pf a tensión nominal. S ∝ V². Sustituye al régimen.
 */
export function motorStartPQ(load, method, vLL_V, vNomLL_V) {
  const sNom_kVA = (SQRT3 * vNomLL_V * method.kI * motorRatedCurrent_A(load, vNomLL_V)) / 1000;
  const s = sNom_kVA * (vLL_V / vNomLL_V) ** 2;
  return { p_kW: s * method.pf, q_kvar: s * Math.sqrt(1 - method.pf ** 2), pmec_kW: 0 };
}

/** Carga agregada: P = P_con·u con modelo P, I o Z constante; Q con su FP. */
export function aggregatePQ(load, u, vLL_V, vNomLL_V) {
  const v = vLL_V / vNomLL_V;
  const k = load.model === 'Z' ? v * v : load.model === 'I' ? v : 1;
  const p = load.pCon_kW * u * k;
  return { p_kW: p, q_kvar: p * tanPhi(load.pf), pmec_kW: null };
}

/**
 * Demanda de una carga energizada a la tensión vLL_V. Una carga desenergizada o
 * apagada demanda cero (medición física cero, P-3); eso lo decide el llamador
 * para la desenergización, y esta función para el estado "apagado".
 */
export function loadDemand(load, ls, vLL_V, vNomLL_V, startMethods) {
  if (ls.state === 'apagado') return { p_kW: 0, q_kvar: 0, pmec_kW: load.kind === 'motor' ? 0 : null };
  if (load.kind === 'motor') {
    if (ls.state === 'arranque') return motorStartPQ(load, startMethods[load.start], vLL_V, vNomLL_V);
    return motorPQ(load, ls.x);
  }
  return aggregatePQ(load, ls.u, vLL_V, vNomLL_V);
}
