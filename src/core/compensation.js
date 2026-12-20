// EnerLab Industrial — banco de condensadores por etapas: cálculo y controlador automático (ESP §4, D-01, D-14).
// Módulo puro. Considera siempre la tensión efectiva de la barra del banco: Q_etapa(V) = Q_etapa,nom·(V/V_nom)².

import { EPS_POWER, tanPhi } from './units.js';

/** Q_C = n·Q_etapa·(V_L/V_nominal)² [kvar], positivo como magnitud entregada. */
export function bankQ_kvar(bank, stepsOn, vLL_V) {
  if (!(stepsOn > 0) || !(vLL_V > 0)) return 0;
  return stepsOn * bank.stepKvar * (vLL_V / bank.vRated_V) ** 2;
}

/** Reactiva efectiva de UNA etapa a la tensión de barra vLL_V [kvar]. */
export function bankEffectiveStepKvar(bank, vLL_V) {
  if (!(vLL_V > 0)) return 0;
  return bank.stepKvar * (vLL_V / bank.vRated_V) ** 2;
}

/** Comprueba que la orden manual de etapas sea un entero en [0, etapas físicas]. */
export function isValidSteps(bank, steps) {
  return Number.isInteger(steps) && steps >= 0 && steps <= bank.steps;
}

/** Crea el estado interno del controlador del banco de condensadores. */
export function createBankController(bankCfg) {
  const ctl = bankCfg.controller;
  return {
    mode: ctl.mode ?? 'manual', // 'manual' | 'auto'
    targetPf: ctl.targetPf ?? 0.96,
    meter: ctl.meter ?? 'PM-00',
    deadband_kvar: ctl.deadband_kvar ?? 25,
    dwell_s: ctl.dwell_s ?? 30,
    reconnectLockout_s: ctl.reconnectLockout_s ?? 180,
    lockoutRemaining_s: 0,
    pendingDir: 0, // -1 (desconectar 1 etapa), 0 (sin cambio), +1 (conectar 1 etapa)
    dwellElapsed_s: 0,
    wasEnergized: true,
    lastDesiredSteps: 0,
  };
}

/**
 * Calcula la acción deseada del controlador automático (sin mutar estado),
 * usando la medición del punto configurado (PM-00 o SUM-MT) y la tensión efectiva
 * de la barra donde está conectado el banco (Q_etapa,eff ∝ V²).
 *
 * Anti-conmutación (sin sobrecompensar):
 * - Si Q medida es capacitiva (< 0) y hay etapas conectadas → retirar etapa (-1).
 * - Para conectar (+1): exige ΔQ > máx(bandaMuerta, 0,55·q_etapa,eff) y que conectar
 *   una etapa efectiva no deje el punto capacitivo (Q_meas - q_etapa,eff ≥ 0).
 * - Para desconectar (-1): exige ΔQ < -máx(bandaMuerta, 0,55·q_etapa,eff).
 */
export function evaluateAutoBankDirection(bankCfg, ctlState, stepResult, currentSteps) {
  const meter = stepResult.meters?.[ctlState.meter];
  const bus = stepResult.buses?.[bankCfg.bus];
  if (!stepResult.converged || !meter || !meter.energized || !bus || !bus.energized) {
    return { dir: 0, qTarget_kvar: null, deltaQ_kvar: null, qStepEff_kvar: 0, idealSteps: currentSteps };
  }
  const vEff = bus.vLL_V;
  const qStepEff = bankEffectiveStepKvar(bankCfg, vEff);
  if (!(qStepEff > EPS_POWER)) {
    return { dir: 0, qTarget_kvar: null, deltaQ_kvar: null, qStepEff_kvar: 0, idealSteps: currentSteps };
  }

  const p = meter.p_kW;
  const q = meter.q_kvar;
  const qTarget = p > EPS_POWER ? p * tanPhi(ctlState.targetPf) : 0;
  const deltaQ = q - qTarget; // > 0 falta compensación inductiva; < 0 exceso de compensación

  // Número de etapas teóricas a tensión efectiva sin quedar capacitivo
  const qLoadEst = q + currentSteps * qStepEff;
  const rawSteps = qLoadEst > qTarget ? Math.round((qLoadEst - qTarget) / qStepEff) : 0;
  let idealSteps = Math.max(0, Math.min(bankCfg.steps, rawSteps));
  while (idealSteps > 0 && qLoadEst - idealSteps * qStepEff < -EPS_POWER) idealSteps--;

  // Protección contra sobrecompensación capacitiva inmediata
  if (q < -EPS_POWER && currentSteps > 0) {
    return { dir: -1, qTarget_kvar: qTarget, deltaQ_kvar: deltaQ, qStepEff_kvar: qStepEff, idealSteps };
  }

  // Banda efectiva anti-oscilación: al menos la banda muerta y 55 % de una etapa efectiva
  const threshold = Math.max(ctlState.deadband_kvar, 0.55 * qStepEff);
  let dir = 0;
  if (deltaQ > threshold && currentSteps < bankCfg.steps && q - qStepEff >= -EPS_POWER) {
    dir = 1;
  } else if (deltaQ < -threshold && currentSteps > 0) {
    dir = -1;
  }
  return { dir, qTarget_kvar: qTarget, deltaQ_kvar: deltaQ, qStepEff_kvar: qStepEff, idealSteps };
}

/**
 * Tiempo restante hasta el próximo evento del controlador (fin de bloqueo o fin de permanencia),
 * para que el reloj virtual divida el paso exactamente en ese instante (P-7).
 */
export function nextBankControllerEvent_s(ctlState) {
  if (ctlState.mode !== 'auto') return Infinity;
  if (ctlState.lockoutRemaining_s > 0) return ctlState.lockoutRemaining_s;
  if (ctlState.pendingDir !== 0) {
    const rem = ctlState.dwell_s - ctlState.dwellElapsed_s;
    return rem > 0 ? rem : 0;
  }
  return Infinity;
}

/**
 * Avanza la lógica del banco durante `dt_s` segundos simulados tras evaluar `stepResult`.
 * Gestiona pérdida de tensión (apertura inmediata de todas las etapas y bloqueo de reconexión,
 * ESP §3 y D-14) y conmutación automática por etapas en modo 'auto'.
 *
 * @returns {{ nextSteps: number, changed: boolean, reason: string|null, diag: object }}
 */
export function advanceBankController(bankCfg, ctlState, stepResult, currentSteps, dt_s) {
  const bankOn = Boolean(stepResult.bank?.energized);
  let nextSteps = currentSteps;
  let changed = false;
  let reason = null;

  // 1. Pérdida de tensión o apertura de Q-BC: abrir todas las etapas y activar bloqueo de reconexión
  if (!bankOn) {
    if (currentSteps > 0) {
      nextSteps = 0;
      changed = true;
      reason = 'perdida-tension';
    }
    if (ctlState.wasEnergized || currentSteps > 0) {
      ctlState.lockoutRemaining_s = ctlState.reconnectLockout_s;
    }
    ctlState.wasEnergized = false;
    ctlState.pendingDir = 0;
    ctlState.dwellElapsed_s = 0;
    ctlState.lastDesiredSteps = 0;
    return { nextSteps, changed, reason, diag: { qStepEff_kvar: 0, dir: 0, lockoutRemaining_s: ctlState.lockoutRemaining_s } };
  }

  // Barra energizada nuevamente
  ctlState.wasEnergized = true;

  // Cuenta regresiva del bloqueo de reconexión (descarga de condensadores)
  const wasLocked = ctlState.lockoutRemaining_s > 0;
  if (wasLocked) {
    ctlState.lockoutRemaining_s = Math.max(0, ctlState.lockoutRemaining_s - dt_s);
  }

  // En modo manual el controlador automático no conmuta etapas (tampoco reconecta tras pérdida)
  if (ctlState.mode !== 'auto') {
    ctlState.pendingDir = 0;
    ctlState.dwellElapsed_s = 0;
    const vEff = stepResult.buses?.[bankCfg.bus]?.vLL_V ?? 0;
    return {
      nextSteps,
      changed,
      reason,
      diag: { qStepEff_kvar: bankEffectiveStepKvar(bankCfg, vEff), dir: 0, lockoutRemaining_s: ctlState.lockoutRemaining_s },
    };
  }

  // En modo automático, mientras estuvo en bloqueo durante este tramo permanece en 0 etapas
  if (wasLocked) {
    ctlState.pendingDir = 0;
    ctlState.dwellElapsed_s = 0;
    const vEff = stepResult.buses?.[bankCfg.bus]?.vLL_V ?? 0;
    return {
      nextSteps,
      changed,
      reason,
      diag: { qStepEff_kvar: bankEffectiveStepKvar(bankCfg, vEff), dir: 0, lockoutRemaining_s: ctlState.lockoutRemaining_s },
    };
  }

  const diag = evaluateAutoBankDirection(bankCfg, ctlState, stepResult, currentSteps);
  ctlState.lastDesiredSteps = diag.idealSteps;

  if (diag.dir === 0) {
    ctlState.pendingDir = 0;
    ctlState.dwellElapsed_s = 0;
  } else {
    if (ctlState.pendingDir === diag.dir) {
      ctlState.dwellElapsed_s += dt_s;
    } else {
      ctlState.pendingDir = diag.dir;
      ctlState.dwellElapsed_s = dt_s;
    }
    if (ctlState.dwellElapsed_s >= ctlState.dwell_s) {
      nextSteps = Math.max(0, Math.min(bankCfg.steps, currentSteps + diag.dir));
      changed = nextSteps !== currentSteps;
      reason = diag.dir > 0 ? 'auto-conectar' : 'auto-desconectar';
      ctlState.pendingDir = 0;
      ctlState.dwellElapsed_s = 0;
    }
  }

  return {
    nextSteps,
    changed,
    reason,
    diag: { ...diag, lockoutRemaining_s: ctlState.lockoutRemaining_s, dwellElapsed_s: ctlState.dwellElapsed_s, pendingDir: ctlState.pendingDir },
  };
}
