// EnerLab Industrial — tarifa industrial didáctica configurable en S/ (ESP §4, C01, D-01, D-08, D-09).
// Módulo puro. C = E_HP·t_HP + E_FP·t_FP + D_max·t_D + max(0, E_Qind − α·E_P)·t_Q.
// Nunca compensa kvarh inductivos con capacitivos mediante neteo silencioso.

import { ND } from './units.js';
import { DEFAULT_PEAK_HOURS } from './energy.js';

export const DEFAULT_TARIFF = Object.freeze({
  schemaVersion: '1.0.0',
  tariffId: 'tarifa-ejemplo-mt-didactica',
  name: 'Tarifa industrial didáctica de ejemplo (NO vigente)',
  fictitious: true,
  disclaimer: 'Precios ficticios de ejemplo con fines didácticos. Estimación del periodo simulado, no factura mensual comercial.',
  currency: 'S/',
  billingPoint: 'SUM-MT', // D-01: punto equivalente MT por defecto (editable a PM-00 para análisis didáctico)
  demandBasis: 'punta', // D-08: máxima en horas punta por defecto (opción 'total')
  peakHours: DEFAULT_PEAK_HOURS,
  t_HP_S_per_kWh: 0.42,
  t_FP_S_per_kWh: 0.26,
  t_D_S_per_kW: 48.5,
  alpha: 0.3,
  t_Q_S_per_kvarh: 0.055,
});

/** Valida parámetros de tarifa didáctica. */
export function validateTariff(t) {
  const errors = [];
  if (!t || typeof t !== 'object') return { ok: false, errors: [{ path: '$', message: 'objeto obligatorio' }] };
  const checkNum = (k, min = 0) => {
    if (typeof t[k] !== 'number' || !Number.isFinite(t[k]) || t[k] < min) {
      errors.push({ path: `$.${k}`, message: `debe ser número finito ≥ ${min}` });
    }
  };
  checkNum('t_HP_S_per_kWh', 0);
  checkNum('t_FP_S_per_kWh', 0);
  checkNum('t_D_S_per_kW', 0);
  checkNum('alpha', 0);
  checkNum('t_Q_S_per_kvarh', 0);
  if (t.billingPoint !== 'SUM-MT' && t.billingPoint !== 'PM-00') {
    errors.push({ path: '$.billingPoint', message: 'debe ser "SUM-MT" o "PM-00"' });
  }
  if (t.demandBasis !== 'punta' && t.demandBasis !== 'total') {
    errors.push({ path: '$.demandBasis', message: 'debe ser "punta" o "total"' });
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Calcula costos didácticos e indicadores económicos a partir del resumen de energía y producción.
 * @param {object} energySum resultado de energySummary() o summary.energy
 * @param {object} prodSum   resumen de producción { actualTotal, unit }
 * @param {object} [tariffCfg] configuración de tarifa (por defecto DEFAULT_TARIFF)
 */
export function calculateTariffCost(energySum, prodSum = null, tariffCfg = DEFAULT_TARIFF, status = null) {
  const t = { ...DEFAULT_TARIFF, ...tariffCfg };
  const meterId = t.billingPoint in (energySum.meters ?? {}) ? t.billingPoint : 'PM-00';
  const m = energySum.meters[meterId];
  const validHours = (m.validSeconds ?? 0) / 3600;

  const eP = m.eP_kWh ?? 0;
  const eHP = m.eP_punta_kWh ?? 0;
  const eFP = m.eP_fueraPunta_kWh ?? 0;
  const eQind = m.eQind_kvarh ?? 0;
  const eQcap = m.eQcap_kvarh ?? 0; // informado aparte, jamás resta a eQind

  // Demanda facturable (D-08 y A.6: diferenciar 0 real de sin ventana completa)
  const rawD = t.demandBasis === 'punta' ? m.maxDemandPunta_kW : m.maxDemand_kW;
  const demandUndetermined = rawD === null || rawD === undefined;
  const dMax_kW = demandUndetermined ? 0 : rawD;

  // Reactiva inductiva excedente sobre el periodo completo simulado (D-09)
  const qAllowed_kvarh = t.alpha * eP;
  const qExcess_kvarh = Math.max(0, eQind - qAllowed_kvarh);

  const costHP_S = eHP * t.t_HP_S_per_kWh;
  const costFP_S = eFP * t.t_FP_S_per_kWh;
  const costEnergy_S = costHP_S + costFP_S;
  const costDemand_S = dMax_kW * t.t_D_S_per_kW;
  const costReactive_S = qExcess_kvarh * t.t_Q_S_per_kvarh;
  const totalCost_S = costEnergy_S + costDemand_S + costReactive_S;

  const actualProd = prodSum?.actualTotal ?? 0;
  const nd = {};
  if (demandUndetermined) nd.demandBillable_kW = ND.SIN_VENTANA;

  const costPerKwh_S = eP > 0 ? totalCost_S / eP : null;
  if (costPerKwh_S === null) nd.costPerKwh_S = ND.INDETERMINADO;

  const costPerUnit_S = actualProd > 0 ? totalCost_S / actualProd : null;
  if (costPerUnit_S === null) nd.costPerUnit_S = ND.INDETERMINADO;

  const ide_kWh_per_unit = actualProd > 0 ? eP / actualProd : null;
  if (ide_kWh_per_unit === null) nd.ide_kWh_per_unit = ND.INDETERMINADO;

  // Factor de potencia medio equivalente del periodo (con E_Qind)
  const sEq_kVAh = Math.hypot(eP, eQind);
  const pfMean = sEq_kVAh > 0 ? eP / sEq_kVAh : null;
  if (pfMean === null) nd.pfMean = ND.INDETERMINADO;

  const isPartialMonth = validHours < 30 * 24 - 1e-6;
  const partial = demandUndetermined || (status != null && status !== 'completada') || energySum.unintegratedSeconds > 0;
  const periodLabel = (partial ? 'Costo parcial. ' : 'Costo del periodo completo. ') +
    (demandUndetermined ? 'Sin demanda facturable determinada. ' : '') + (isPartialMonth
    ? `Estimación didáctica para ${validHours.toFixed(1).replace(".", ",")} h simuladas (no constituye factura mensual)`
    : 'Estimación didáctica para periodo de 30 días (tarifa de ejemplo no vigente)');

  return {
    tariffId: t.tariffId,
    tariffName: t.name,
    fictitious: true,
    currency: t.currency,
    billingPoint: meterId,
    demandBasis: t.demandBasis,
    periodHours: validHours,
    isPartialMonth,
    periodLabel,
    partial,
    energy: {
      eP_kWh: eP,
      eHP_kWh: eHP,
      eFP_kWh: eFP,
      eQind_kvarh: eQind,
      eQcap_kvarh: eQcap,
      qAllowed_kvarh,
      qExcess_kvarh,
      lossP_kWh: energySum.lossP_kWh ?? 0,
    },
    demand: {
      billable_kW: demandUndetermined ? null : dMax_kW,
      maxTotal_kW: m.maxDemand_kW,
      maxPunta_kW: m.maxDemandPunta_kW,
      maxFueraPunta_kW: m.maxDemandFueraPunta_kW,
      loadFactor: m.loadFactor,
    },
    costs: {
      energyHP_S: costHP_S,
      energyFP_S: costFP_S,
      energyTotal_S: costEnergy_S,
      demand_S: costDemand_S,
      reactiveExcess_S: costReactive_S,
      total_S: totalCost_S,
    },
    kpis: {
      costPerKwh_S,
      costPerUnit_S,
      ide_kWh_per_unit,
      pfMean,
      productionTotal: actualProd,
      productionUnit: prodSum?.unit ?? 'L',
    },
    nd,
  };
}
