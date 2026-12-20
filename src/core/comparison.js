// EnerLab Industrial — comparación base vs. optimizada con candado de equivalencia P-8 (ESP §4, §7 C01).
// Módulo puro. Si la producción real difiere más allá de la tolerancia (0,5 % por defecto),
// la comparación se marca "no comparable" y no se emite ahorro porcentual engañoso.

import { calculateTariffCost, DEFAULT_TARIFF, validateTariff } from './tariff.js';

export const DEFAULT_PRODUCTION_TOL_REL = 0.005; // 0,5 % provisional (P-8)

/**
 * Compara dos ejecuciones de simulación (`base` y `optimized`) verificando equivalencia de
 * planta, configuración, semilla, horizonte, producción solicitada y producción real (P-8).
 *
 * @param {object} base      { meta:{plantId,configHash,seed,startIso,duration_s}, summary }
 * @param {object} optimized { meta:{plantId,configHash,seed,startIso,duration_s}, summary }
 * @param {object} [opts]    { tariff, productionTolRel = 0.005 }
 */
export function compareScenarios(base, optimized, opts = {}) {
  const tariff = opts.tariff ?? base.summary.tariff ?? DEFAULT_TARIFF;
  const prodTolRel = opts.productionTolRel ?? DEFAULT_PRODUCTION_TOL_REL;

  const bCost = calculateTariffCost(base.summary.energy, base.summary.production, tariff, base.summary.status);
  const oCost = calculateTariffCost(optimized.summary.energy, optimized.summary.production, tariff, optimized.summary.status);

  const reasons = [];
  const bm = base.meta ?? base.summary.conditions ?? {};
  const om = optimized.meta ?? optimized.summary.conditions ?? {};
  const tariffKey = t => JSON.stringify([t?.currency,t?.billingPoint,t?.demandBasis,t?.alpha,
    t?.t_HP_S_per_kWh,t?.t_FP_S_per_kWh,t?.t_D_S_per_kW,t?.t_Q_S_per_kvarh,
    t?.peakHours?.startHour,t?.peakHours?.endHour]);
  for (const [run,meta,label] of [[base,bm,'Base'],[optimized,om,'Optimizada']]) {
    const s = run.summary;
    const duration = meta.duration_s;
    if (run.cancelled || (run.status && run.status !== 'completada') || s.status !== 'completada' ||
        !(duration > 0) || s.t_s !== duration || s.energy.validSeconds !== duration ||
        s.energy.unintegratedSeconds !== 0 || (run.duration_s ?? duration) !== duration ||
        Object.values(s.energy.meters).some(m => m.validSeconds !== duration)) {
      reasons.push(label + ' sin cobertura completa');
    }
    if (!s.conditions || ['plantId','configHash','seed','startIso','duration_s'].some(k =>
      meta[k] == null || meta[k] !== s.conditions[k] || (run[k] != null && run[k] !== meta[k])) ||
      (run.start && run.start !== meta.startIso) || s.seed !== meta.seed) reasons.push(label + ' con metadatos inconsistentes');
    if (!s.production?.unit || (run.productionUnit && s.production.unit !== run.productionUnit) ||
        !Number.isFinite(s.production.actualTotal) || !Number.isFinite(s.production.requestedTotal)) reasons.push(label + ' sin producción verificable');
    if (!s.services || !Object.keys(s.services).length) reasons.push(label + ' sin registro de servicios críticos');
    if (!validateTariff(s.tariff).ok || tariffKey(s.tariff) !== tariffKey(tariff)) reasons.push(label + ' con tarifa incompatible');
  }
  if (bCost.partial || oCost.partial) reasons.push('Costo parcial o demanda indeterminada');
  if (JSON.stringify(base.summary.conditions) !== JSON.stringify(optimized.summary.conditions)) reasons.push('Condiciones de operación distintas');
  if (JSON.stringify(base.summary.services) !== JSON.stringify(optimized.summary.services)) reasons.push('Disponibilidad de servicios críticos distinta');
  if (base.summary.production?.unit !== optimized.summary.production?.unit) reasons.push('Unidades de producción distintas');

  if (bm.plantId && om.plantId && bm.plantId !== om.plantId) {
    reasons.push(`Plantas distintas (${bm.plantId} vs. ${om.plantId})`);
  }
  if (bm.configHash && om.configHash && bm.configHash !== om.configHash) {
    reasons.push('Configuraciones de planta con hash distinto (C01)');
  }
  if (bm.seed !== undefined && om.seed !== undefined && bm.seed !== om.seed) {
    reasons.push(`Semillas distintas (${bm.seed} vs. ${om.seed})`);
  }
  if (bm.startIso && om.startIso && bm.startIso !== om.startIso) {
    reasons.push(`Fecha inicial distinta (${bm.startIso} vs. ${om.startIso})`);
  }
  if (bm.duration_s !== undefined && om.duration_s !== undefined && bm.duration_s !== om.duration_s) {
    reasons.push(`Horizonte distinto (${bm.duration_s} s vs. ${om.duration_s} s)`);
  }

  const reqBase = base.summary.production?.requestedTotal ?? 0;
  const reqOpt = optimized.summary.production?.requestedTotal ?? 0;
  const reqDiffRel = Math.abs(reqOpt - reqBase) / Math.max(Math.abs(reqBase), 1);
  if (reqDiffRel > 1e-4) {
    reasons.push(`Producción solicitada distinta (${reqBase.toFixed(0)} vs. ${reqOpt.toFixed(0)})`);
  }

  // Candado P-8: equivalencia de la producción REAL
  const actBase = base.summary.production?.actualTotal ?? 0;
  const actOpt = optimized.summary.production?.actualTotal ?? 0;
  const actDiffAbs = actOpt - actBase;
  const actDiffRel = Math.abs(actDiffAbs) / Math.max(Math.abs(actBase), 1);
  const productionEquivalent = actDiffRel <= prodTolRel;
  if (!productionEquivalent) {
    reasons.push(
      `Producción real no equivalente (P-8): diferencia ${(actDiffRel * 100).toFixed(2).replace(".", ",")} % > tolerancia ${(prodTolRel * 100).toFixed(2).replace(".", ",")} % (${actBase.toFixed(0)} vs. ${actOpt.toFixed(0)} ${base.summary.production?.unit ?? 'L'})`
    );
  }

  const comparable = reasons.length === 0;

  const baseTotal = bCost.costs.total_S;
  const optTotal = oCost.costs.total_S;
  const savings_S = comparable ? baseTotal - optTotal : null;
  const savings_pct = comparable && baseTotal > 0 ? (100 * (baseTotal - optTotal)) / baseTotal : null;

  const delta = (a, b) => (a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b) ? b - a : null);
  const pct = (a, b) => (a !== null && b !== null && a > 0 ? (100 * (b - a)) / a : null);

  return {
    comparable,
    status: comparable ? 'comparable' : 'no-comparable',
    reasons,
    productionCheck: {
      baseActual: actBase,
      optimizedActual: actOpt,
      diffAbs: actDiffAbs,
      diffRel: actDiffRel,
      toleranceRel: prodTolRel,
      equivalent: productionEquivalent,
    },
    base: {
      tariff: bCost,
      alarmsTotal: base.summary.alarms?.totalCreated ?? 0,
      unmetProduction: base.summary.production?.unmetTotal ?? 0,
    },
    optimized: {
      tariff: oCost,
      alarmsTotal: optimized.summary.alarms?.totalCreated ?? 0,
      unmetProduction: optimized.summary.production?.unmetTotal ?? 0,
    },
    deltas: {
      energyP_kWh: delta(bCost.energy.eP_kWh, oCost.energy.eP_kWh),
      energyP_pct: pct(bCost.energy.eP_kWh, oCost.energy.eP_kWh),
      qExcess_kvarh: delta(bCost.energy.qExcess_kvarh, oCost.energy.qExcess_kvarh),
      lossP_kWh: delta(bCost.energy.lossP_kWh, oCost.energy.lossP_kWh),
      demandBillable_kW: delta(bCost.demand.billable_kW, oCost.demand.billable_kW),
      ide_kWh_per_unit: delta(bCost.kpis.ide_kWh_per_unit, oCost.kpis.ide_kWh_per_unit),
      cost_S: comparable ? delta(baseTotal, optTotal) : null,
      savings_S,
      savings_pct,
      nd: comparable
        ? baseTotal > 0 ? {} : { savings_pct: 'indeterminado' }
        : { savings_S: 'no-comparable', savings_pct: 'no-comparable' },
    },
  };
}
