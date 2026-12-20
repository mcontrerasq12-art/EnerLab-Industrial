// EnerLab Industrial — producción solicitada vs. realizada e IDE (ESP §4, I-09, D-10).
// Módulo puro. Sin circularidad: la disponibilidad depende solo del estado de energización
// y marcha de los equipos de procesos críticos, nunca de la potencia eléctrica.

import { ND } from './units.js';

/**
 * Evalúa la producción instantánea [unidad/h] para un StepResult.
 * Regla D-10:
 * - Si la ventana CIP está activa o la planta no tiene energía → producción real = 0.
 * - En caso contrario: real = mín(solicitada, capacidad_nom × mín(disponibilidad procesos críticos)),
 *   donde disponibilidad_p = equipos energizados en 'marcha' / total de equipos del proceso p.
 */
export function evaluateProduction(model, stepResult, { requested_per_h = 0, cipActive = false } = {}) {
  const unit = model.production?.unit ?? 'L';
  const capacity_per_h = model.production?.capacity_per_h ?? 10000;
  const req = Math.max(0, Math.min(requested_per_h, capacity_per_h));

  const availability = {};
  let minCriticalAvail = 1;
  let hasCritical = false;

  for (const pr of model.processes) {
    const loads = model.loads.filter((l) => l.process === pr.id);
    const total = loads.length;
    const runningSteady = loads.filter((l) => {
      const r = stepResult.loads?.[l.id];
      return r && r.energized && r.state === 'marcha';
    }).length;
    const avail = total > 0 ? runningSteady / total : 0;
    availability[pr.id] = { critical: pr.critical, total, runningSteady, avail };
    if (pr.critical) {
      hasCritical = true;
      if (avail < minCriticalAvail) minCriticalAvail = avail;
    }
  }

  if (!hasCritical) minCriticalAvail = 0;

  let actual_per_h = 0;
  let limitedBy = null;
  if (!stepResult.converged) {
    return {
      unit,
      capacity_per_h,
      requested_per_h: req,
      actual_per_h: null,
      cipActive,
      minCriticalAvail: null,
      limitedBy: ND.NO_CONVERGENTE,
      availability,
      nd: { actual_per_h: ND.NO_CONVERGENTE },
    };
  }

  if (cipActive) {
    actual_per_h = 0;
    limitedBy = 'cip';
  } else {
    const maxByCritical = capacity_per_h * minCriticalAvail;
    actual_per_h = Math.min(req, maxByCritical);
    if (actual_per_h < req - 1e-9) {
      const limiting = Object.entries(availability)
        .filter(([, a]) => a.critical && Math.abs(a.avail - minCriticalAvail) < 1e-9)
        .map(([id]) => id);
      limitedBy = limiting.join(',');
    }
  }

  return {
    unit,
    capacity_per_h,
    requested_per_h: req,
    actual_per_h,
    cipActive,
    minCriticalAvail,
    limitedBy,
    availability,
    nd: {},
  };
}

/** Acumulador de producción acumulada e IDE = energía / producción real (ESP §4). */
export function createProductionTracker(model) {
  return {
    unit: model.production?.unit ?? 'L',
    requestedTotal: 0,
    actualTotal: 0,
    unmetTotal: 0,
    cipSeconds: 0,
    validSeconds: 0,
  };
}

/** Integra la producción en un intervalo integrable `dt_s`. Respeta P-4 (no integra si no convergió). */
export function integrateProduction(tracker, prodStep, dt_s, integrable) {
  if (!integrable || prodStep.actual_per_h === null || !(dt_s > 0)) return;
  const dt_h = dt_s / 3600;
  const req = prodStep.requested_per_h * dt_h;
  const act = prodStep.actual_per_h * dt_h;
  tracker.requestedTotal += req;
  tracker.actualTotal += act;
  tracker.unmetTotal += Math.max(0, req - act);
  if (prodStep.cipActive) tracker.cipSeconds += dt_s;
  tracker.validSeconds += dt_s;
}

/** Calcula el IDE [kWh / unidad de producción]; null + 'indeterminado' si producción real = 0. */
export function computeIde(energy_kWh, actualProductionTotal) {
  if (!(actualProductionTotal > 0)) {
    return { ide: null, nd: ND.INDETERMINADO };
  }
  return { ide: energy_kWh / actualProductionTotal, nd: null };
}
