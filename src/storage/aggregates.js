// EnerLab Industrial — agregación horaria/diaria exacta y reducción mín/máx de gráficos (PLAN §8, U02).
// Módulo puro. La suma de energías horarias y diarias coincide con la energía total del motor.

import { limaParts, formatIsoLima } from '../core/clock.js';
import { ND } from '../core/units.js';

function createBucket(key, startEpoch_s, label) {
  return {
    key,
    startEpoch_s,
    label,
    validSeconds: 0,
    eP_PM00_kWh: 0,
    eP_SUMMT_kWh: 0,
    eQind_PM00_kvarh: 0,
    eQcap_PM00_kvarh: 0,
    eQind_SUMMT_kvarh: 0,
    lossP_kWh: 0,
    pMin_kW: Infinity,
    pMax_kW: -Infinity,
    vMin_V: Infinity,
    vMax_V: -Infinity,
    vWeightedSum: 0,
    prodRequested: 0,
    prodActual: 0,
    maxDemand15m_kW: null,
  };
}

function finalizeBucket(b) {
  const hrs = b.validSeconds / 3600;
  const hasData = b.validSeconds > 0;
  const ide = b.prodActual > 0 ? b.eP_PM00_kWh / b.prodActual : null;
  return {
    key: b.key,
    startEpoch_s: b.startEpoch_s,
    isoStart: formatIsoLima(b.startEpoch_s),
    label: b.label,
    validSeconds: b.validSeconds,
    eP_PM00_kWh: b.eP_PM00_kWh,
    eP_SUMMT_kWh: b.eP_SUMMT_kWh,
    eQind_PM00_kvarh: b.eQind_PM00_kvarh,
    eQcap_PM00_kvarh: b.eQcap_PM00_kvarh,
    eQind_SUMMT_kvarh: b.eQind_SUMMT_kvarh,
    lossP_kWh: b.lossP_kWh,
    pAvg_kW: hrs > 0 ? b.eP_PM00_kWh / hrs : 0,
    pMin_kW: hasData ? b.pMin_kW : 0,
    pMax_kW: hasData ? b.pMax_kW : 0,
    vAvg_V: hasData ? b.vWeightedSum / b.validSeconds : 0,
    vMin_V: hasData ? b.vMin_V : 0,
    vMax_V: hasData ? b.vMax_V : 0,
    prodRequested: b.prodRequested,
    prodActual: b.prodActual,
    ide_kWh_per_unit: ide,
    nd: ide === null ? { ide_kWh_per_unit: ND.INDETERMINADO } : {},
  };
}

const p2 = (n) => String(n).padStart(2, '0');

/**
 * Crea un acumulador incremental de agregados horarios y diarios que recibe cada
 * paso elemental del simulador (sin perder energía ni eventos).
 */
export function createAggregateCollector(startEpoch_s) {
  const hours = new Map();
  const days = new Map();

  function addStep(stepResult, t0_s, dt_s) {
    if (!stepResult?.integrable || !(dt_s > 0)) return;
    const epoch0 = startEpoch_s + t0_s;
    const lp = limaParts(epoch0);
    const hKey = `${lp.year}-${p2(lp.month)}-${p2(lp.day)}T${p2(lp.hour)}`;
    const dKey = `${lp.year}-${p2(lp.month)}-${p2(lp.day)}`;

    const hEpoch = epoch0 - (lp.minute * 60 + lp.second);
    const dEpoch = epoch0 - lp.secOfDay;

    let hb = hours.get(hKey);
    if (!hb) {
      hb = createBucket(hKey, hEpoch, `${p2(lp.day)}/${p2(lp.month)} ${p2(lp.hour)}:00`);
      hours.set(hKey, hb);
    }
    let db = days.get(dKey);
    if (!db) {
      db = createBucket(dKey, dEpoch, `${p2(lp.day)}/${p2(lp.month)}/${lp.year}`);
      days.set(dKey, db);
    }

    const dt_h = dt_s / 3600;
    const pm00 = stepResult.meters['PM-00'];
    const sumMt = stepResult.meters['SUM-MT'];
    const vTG = stepResult.buses.TG.vLL_V ?? 0;
    const p = pm00.p_kW ?? 0;
    const q = pm00.q_kvar ?? 0;
    const pMT = sumMt.p_kW ?? 0;
    const qMT = sumMt.q_kvar ?? 0;
    const lossP = stepResult.totals?.lossP_kW ?? 0;
    const prodReq = (stepResult.production?.requested_per_h ?? 0) * dt_h;
    const prodAct = (stepResult.production?.actual_per_h ?? 0) * dt_h;

    for (const b of [hb, db]) {
      b.validSeconds += dt_s;
      b.eP_PM00_kWh += p * dt_h;
      b.eP_SUMMT_kWh += pMT * dt_h;
      if (q > 0) b.eQind_PM00_kvarh += q * dt_h;
      else if (q < 0) b.eQcap_PM00_kvarh += -q * dt_h;
      if (qMT > 0) b.eQind_SUMMT_kvarh += qMT * dt_h;
      b.lossP_kWh += lossP * dt_h;
      if (p < b.pMin_kW) b.pMin_kW = p;
      if (p > b.pMax_kW) b.pMax_kW = p;
      if (vTG < b.vMin_V) b.vMin_V = vTG;
      if (vTG > b.vMax_V) b.vMax_V = vTG;
      b.vWeightedSum += vTG * dt_s;
      b.prodRequested += prodReq;
      b.prodActual += prodAct;
    }
  }

  return {
    addStep,
    finalize() {
      return {
        hourly: [...hours.values()].map(finalizeBucket),
        daily: [...days.values()].map(finalizeBucket),
      };
    },
  };
}

/**
 * Reducción de puntos por cubeta mín/máx para gráficos de periodos largos (PLAN §8: ≤ 2 000 puntos).
 * Preserva todos los picos y valles sin distorsionar la envolvente visual.
 */
export function downsampleMinMax(points, getY, maxPoints = 1000) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points ?? [];
  const bucketCount = Math.max(2, Math.floor(maxPoints / 2));
  const step = points.length / bucketCount;
  const out = [];
  for (let b = 0; b < bucketCount; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(points.length, Math.floor((b + 1) * step));
    if (start >= end) continue;
    let minIdx = start;
    let maxIdx = start;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = start; i < end; i++) {
      const v = getY(points[i]);
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < minV) { minV = v; minIdx = i; }
        if (v > maxV) { maxV = v; maxIdx = i; }
      }
    }
    if (minIdx === maxIdx) {
      out.push(points[minIdx]);
    } else if (minIdx < maxIdx) {
      out.push(points[minIdx], points[maxIdx]);
    } else {
      out.push(points[maxIdx], points[minIdx]);
    }
  }
  return out;
}
