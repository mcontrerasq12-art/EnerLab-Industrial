// EnerLab Industrial — integración de energía y demanda máxima en ventanas de 15 min (ESP §4, D-08, D-09, P-4, P-7).
// Módulo puro. Reactiva inductiva y capacitiva en acumuladores separados; nunca integra resultados inválidos.

import { DEMAND_WINDOW_S, limaParts } from './clock.js';
import { ND } from './units.js';

/** Horario punta didáctico por defecto (D-08: ejemplo 18:00–23:00 rotulado, no vigente). */
export const DEFAULT_PEAK_HOURS = Object.freeze({
  startHour: 18,
  endHour: 23,
  label: 'Horario punta didáctico (ejemplo 18:00–23:00, no vigente)',
});

/** Indica si el instante Unix [s] pertenece al horario punta configurado (en zona fija -05:00). */
export function isPeakTime(epoch_s, peakHours = DEFAULT_PEAK_HOURS) {
  const { hour } = limaParts(epoch_s);
  return hour >= peakHours.startHour && hour < peakHours.endHour;
}

function createMeterAccumulator(meterId, startEpoch_s) {
  const winIndex = Math.floor(startEpoch_s / DEMAND_WINDOW_S);
  const alignedStart = startEpoch_s % DEMAND_WINDOW_S === 0;
  return {
    id: meterId,
    eP_kWh: 0,
    eP_punta_kWh: 0,
    eP_fueraPunta_kWh: 0,
    eQind_kvarh: 0,
    eQcap_kvarh: 0,
    validSeconds: 0,
    unintegratedSeconds: 0,
    maxDemand_kW: null,
    maxDemandAt_s: null,
    maxDemandPunta_kW: null,
    maxDemandPuntaAt_s: null,
    maxDemandFueraPunta_kW: null,
    maxDemandFueraPuntaAt_s: null,
    completedWindowCount: 0,
    completedPeakWindowCount: 0,
    completedOffPeakWindowCount: 0,
    partialWindowCount: 0,
    completedWindows: [],
    currentWindow: {
      windowIndex: winIndex,
      startEpoch_s: winIndex * DEMAND_WINDOW_S,
      alignedStart,
      elapsed_s: 0,
      valid_s: 0,
      energy_kWh: 0,
      isPeak: isPeakTime(winIndex * DEMAND_WINDOW_S),
    },
  };
}

/** Crea el integrador de energía y demanda para todos los medidores del modelo. */
export function createEnergyTracker(meterIds, startEpoch_s, peakHours = DEFAULT_PEAK_HOURS) {
  const meters = {};
  for (const id of meterIds) meters[id] = createMeterAccumulator(id, startEpoch_s);
  return {
    startEpoch_s,
    peakHours,
    validSeconds: 0,
    unintegratedSeconds: 0,
    lossP_kWh: 0,
    lossQ_kvarh: 0,
    bankQ_kvarh: 0,
    meters,
  };
}

function closeWindowIfEnded(acc, endEpoch_s, startEpoch_s, peakHours) {
  const w = acc.currentWindow;
  const winEndEpoch = (w.windowIndex + 1) * DEMAND_WINDOW_S;
  if (endEpoch_s < winEndEpoch) return;

  const isComplete = w.alignedStart && w.elapsed_s === DEMAND_WINDOW_S && w.valid_s === DEMAND_WINDOW_S;
  if (isComplete) {
    const demand_kW = w.energy_kWh / 0.25; // D = E_intervalo / 0,25 h
    const endT_s = winEndEpoch - startEpoch_s;
    const peak = isPeakTime(w.startEpoch_s, peakHours);
    acc.completedWindowCount += 1;
    acc.completedWindows.push({
      windowIndex: w.windowIndex,
      start_s: w.startEpoch_s - startEpoch_s,
      end_s: endT_s,
      energy_kWh: w.energy_kWh,
      demand_kW,
      isPeak: peak,
    });
    if (acc.maxDemand_kW === null || demand_kW > acc.maxDemand_kW) {
      acc.maxDemand_kW = demand_kW;
      acc.maxDemandAt_s = endT_s;
    }
    if (peak) {
      acc.completedPeakWindowCount += 1;
      if (acc.maxDemandPunta_kW === null || demand_kW > acc.maxDemandPunta_kW) {
        acc.maxDemandPunta_kW = demand_kW;
        acc.maxDemandPuntaAt_s = endT_s;
      }
    } else {
      acc.completedOffPeakWindowCount += 1;
      if (acc.maxDemandFueraPunta_kW === null || demand_kW > acc.maxDemandFueraPunta_kW) {
        acc.maxDemandFueraPunta_kW = demand_kW;
        acc.maxDemandFueraPuntaAt_s = endT_s;
      }
    }
  } else if (w.elapsed_s > 0) {
    acc.partialWindowCount += 1;
  }

  const nextIdx = Math.floor(endEpoch_s / DEMAND_WINDOW_S);
  acc.currentWindow = {
    windowIndex: nextIdx,
    startEpoch_s: nextIdx * DEMAND_WINDOW_S,
    alignedStart: endEpoch_s % DEMAND_WINDOW_S === 0,
    elapsed_s: 0,
    valid_s: 0,
    energy_kWh: 0,
    isPeak: isPeakTime(nextIdx * DEMAND_WINDOW_S, peakHours),
  };
}

/**
 * Integra un tramo elemental [epochStart_s, epochStart_s + dt_s] para un medidor.
 * Si el tramo cruza un límite de 15 min, se divide internamente en tramos exactos
 * para garantizar alineamiento al reloj virtual (:00, :15, :30, :45).
 * P-4: si `integrable` es falso, NO integra energía y contabiliza el tiempo no integrado.
 */
export function integrateMeterSlice(tracker, meterId, p_kW, q_kvar, epochStart_s, dt_s, integrable = true) {
  if (!(dt_s > 0)) return;
  const acc = tracker.meters[meterId];
  if (!acc) return;

  let curEpoch = epochStart_s;
  let rem = dt_s;
  while (rem > 0) {
    const wEnd = (acc.currentWindow.windowIndex + 1) * DEMAND_WINDOW_S;
    const chunk = Math.min(rem, wEnd - curEpoch);
    acc.currentWindow.elapsed_s += chunk;

    if (integrable && typeof p_kW === 'number' && Number.isFinite(p_kW)) {
      const dt_h = chunk / 3600;
      const dE = p_kW * dt_h;
      acc.eP_kWh += dE;
      if (isPeakTime(curEpoch, tracker.peakHours)) acc.eP_punta_kWh += dE;
      else acc.eP_fueraPunta_kWh += dE;

      if (typeof q_kvar === 'number' && Number.isFinite(q_kvar)) {
        if (q_kvar > 0) acc.eQind_kvarh += q_kvar * dt_h;
        else if (q_kvar < 0) acc.eQcap_kvarh += -q_kvar * dt_h; // magnitud capacitiva separada
      }
      acc.validSeconds += chunk;
      acc.currentWindow.valid_s += chunk;
      acc.currentWindow.energy_kWh += dE;
    } else {
      acc.unintegratedSeconds += chunk;
    }

    curEpoch += chunk;
    rem -= chunk;
    closeWindowIfEnded(acc, curEpoch, tracker.startEpoch_s, tracker.peakHours);
  }
}

/** Integra un StepResult completo durante `dt_s` comenzando en `epochStart_s`. */
export function integrateStep(tracker, stepResult, epochStart_s, dt_s) {
  if (!(dt_s > 0)) return;
  const integrable = Boolean(stepResult.integrable);
  if (integrable) {
    tracker.validSeconds += dt_s;
    const dt_h = dt_s / 3600;
    if (stepResult.totals) {
      tracker.lossP_kWh += (stepResult.totals.lossP_kW ?? 0) * dt_h;
      tracker.lossQ_kvarh += (stepResult.totals.lossQ_kvar ?? 0) * dt_h;
      tracker.bankQ_kvarh += (stepResult.totals.bankQ_kvar ?? 0) * dt_h;
    }
  } else {
    tracker.unintegratedSeconds += dt_s;
  }

  for (const id of Object.keys(tracker.meters)) {
    const m = stepResult.meters?.[id];
    const p = integrable && m ? m.p_kW : null;
    const q = integrable && m ? m.q_kvar : null;
    integrateMeterSlice(tracker, id, p, q, epochStart_s, dt_s, integrable);
  }
}

/** Resumen de lectura para un medidor (incluye ventana parcial aparte y factor de carga). */
export function meterEnergySummary(acc) {
  const validHours = acc.validSeconds / 3600;
  const hasMaxDemand = acc.completedWindowCount > 0 && acc.maxDemand_kW !== null;
  const hasLoadFactor = hasMaxDemand && acc.maxDemand_kW > 0 && validHours > 0;
  const w = acc.currentWindow;
  const nd = {};
  if (!hasMaxDemand) nd.maxDemand_kW = ND.SIN_VENTANA;
  if (acc.completedPeakWindowCount === 0) nd.maxDemandPunta_kW = ND.SIN_VENTANA;
  if (acc.completedOffPeakWindowCount === 0) nd.maxDemandFueraPunta_kW = ND.SIN_VENTANA;
  if (!hasLoadFactor) nd.loadFactor = !hasMaxDemand ? ND.SIN_VENTANA : ND.INDETERMINADO;
  return {
    eP_kWh: acc.eP_kWh,
    eP_punta_kWh: acc.eP_punta_kWh,
    eP_fueraPunta_kWh: acc.eP_fueraPunta_kWh,
    eQind_kvarh: acc.eQind_kvarh,
    eQcap_kvarh: acc.eQcap_kvarh,
    maxDemand_kW: acc.maxDemand_kW,
    maxDemandAt_s: acc.maxDemandAt_s,
    maxDemandPunta_kW: acc.maxDemandPunta_kW,
    maxDemandPuntaAt_s: acc.maxDemandPuntaAt_s,
    maxDemandFueraPunta_kW: acc.maxDemandFueraPunta_kW,
    maxDemandFueraPuntaAt_s: acc.maxDemandFueraPuntaAt_s,
    completedWindowCount: acc.completedWindowCount,
    completedPeakWindowCount: acc.completedPeakWindowCount,
    completedOffPeakWindowCount: acc.completedOffPeakWindowCount,
    partialWindowCount: acc.partialWindowCount,
    currentWindow: {
      elapsed_s: w.elapsed_s,
      valid_s: w.valid_s,
      energy_kWh: w.energy_kWh,
      meanSoFar_kW: w.valid_s > 0 ? w.energy_kWh / (w.valid_s / 3600) : 0,
      demandOn15mBase_kW: w.energy_kWh / 0.25,
      isComplete: false,
    },
    loadFactor: hasLoadFactor ? acc.eP_kWh / (acc.maxDemand_kW * validHours) : null,
    nd,
    validSeconds: acc.validSeconds,
    unintegratedSeconds: acc.unintegratedSeconds,
  };
}

/** Resumen global de energía y demanda para StepResult / informes. */
export function energySummary(tracker) {
  const meters = {};
  for (const [id, acc] of Object.entries(tracker.meters)) meters[id] = meterEnergySummary(acc);
  return {
    validSeconds: tracker.validSeconds,
    unintegratedSeconds: tracker.unintegratedSeconds,
    lossP_kWh: tracker.lossP_kWh,
    lossQ_kvarh: tracker.lossQ_kvarh,
    bankQ_kvarh: tracker.bankQ_kvarh,
    peakHours: tracker.peakHours,
    meters,
  };
}
