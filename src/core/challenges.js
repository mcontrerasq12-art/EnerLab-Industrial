// EnerLab Industrial — evaluación de retos energéticos/productivos, aplicación de overrides y control U03 (H5).
// Módulo puro: sin DOM ni almacenamiento. Consume únicamente salidas reales del motor.

import { CAPABILITIES } from './version.js';
import { isAllowedOverridePath, validatePlant } from './validation.js';
import { calculateTariffCost, DEFAULT_TARIFF } from './tariff.js';

const CAP_ALIASES = {
  'generacion-aislada': 'generacionAislada',
  'multiples-transformadores': 'multiplesTransformadores',
};


export const SUPPORTED_OBJECTIVE_METRICS = Object.freeze({
  pfMean_PM00: { label: 'FP medio equivalente en PM-00 (TG)', unit: '', decimals: 2, defaultOp: '>=' },
  pfMean_SUMMT: { label: 'FP medio equivalente en SUM-MT', unit: '', decimals: 2, defaultOp: '>=' },
  maxDemand_PM00_kW: { label: 'Demanda máxima 15 min en PM-00', unit: 'kW', decimals: 2, defaultOp: '<=' },
  maxDemandPunta_SUMMT_kW: { label: 'Demanda máxima en punta (SUM-MT)', unit: 'kW', decimals: 2, defaultOp: '<=' },
  eP_PM00_kWh: { label: 'Energía activa acumulada PM-00', unit: 'kWh', decimals: 2, defaultOp: '<=' },
  eP_SUMMT_kWh: { label: 'Energía activa acumulada SUM-MT', unit: 'kWh', decimals: 2, defaultOp: '<=' },
  qExcess_SUMMT_kvarh: { label: 'Reactiva inductiva excedente SUM-MT', unit: 'kvarh', decimals: 2, defaultOp: '<=' },
  productionActual: { label: 'Producción real acumulada', unit: 'unid.', decimals: 0, defaultOp: '>=' },
  productionCompliance_pct: { label: 'Cumplimiento de producción (sin paradas CIP/mant.)', unit: '%', decimals: 1, defaultOp: '>=' },
  ide_PM00: { label: 'IDE energético en PM-00', unit: 'kWh/u', decimals: 3, defaultOp: '<=' },
  ide_SUMMT: { label: 'IDE energético en SUM-MT', unit: 'kWh/u', decimals: 3, defaultOp: '<=' },
  tariffTotal_S: { label: 'Costo energético estimado', unit: 'S/', decimals: 2, defaultOp: '<=' },
  maxT1Loading_pct: { label: 'Cargabilidad máxima del transformador T1', unit: '%', decimals: 1, defaultOp: '<=' },
  minBusVoltage_pu: { label: 'Tensión mínima en barras BT', unit: 'pu', decimals: 3, defaultOp: '>=' },
  tripsCount: { label: 'Disparos de protección acumulados', unit: '', decimals: 0, defaultOp: '<=' },
  criticalAlarmsActive: { label: 'Alarmas críticas activas al cierre', unit: '', decimals: 0, defaultOp: '==' },
});

/** Comprueba si todas las capacidades exigidas por un reto están disponibles en el motor (U03). */
export function checkChallengeCapabilities(scenario) {
  const req = scenario?.challenge?.requires;
  if (!Array.isArray(req) || req.length === 0) return { ok: true, unsupported: [] };
  const unsupported = [];
  for (const raw of req) {
    const norm = CAP_ALIASES[raw] ?? raw;
    if (!CAPABILITIES[norm]) unsupported.push(raw);
  }
  return { ok: unsupported.length === 0, unsupported };
}

/**
 * Aplica de forma segura la lista blanca de `overrides` de un escenario sobre una copia
 * de la configuración de planta y valida el resultado con `validatePlant`.
 */
export function applyScenarioOverrides(basePlantCfg, scenario) {
  const cfg = JSON.parse(JSON.stringify(basePlantCfg));
  const overrides = scenario?.overrides;
  if (!Array.isArray(overrides) || overrides.length === 0) {
    return { ok: true, plantCfg: cfg, errors: [] };
  }
  const errors = [];
  for (let i = 0; i < overrides.length; i++) {
    const ov = overrides[i];
    const path = ov?.path;
    if (typeof path !== 'string' || !isAllowedOverridePath(path)) {
      errors.push({ path: `$.overrides[${i}].path`, message: `ruta no permitida: "${path}"` });
      continue;
    }
    if (path === 'shifts') {
      if (!Array.isArray(ov.value) || ov.value.length === 0) {
        errors.push({ path: `$.overrides[${i}].value`, message: 'shifts debe ser un arreglo no vacío' });
      } else {
        cfg.shifts = JSON.parse(JSON.stringify(ov.value));
      }
      continue;
    }
    if (path.startsWith('loads.')) {
      const [, loadId, prop] = path.split('.');
      const ld = (cfg.loads ?? []).find((l) => l.id === loadId);
      if (!ld) {
        errors.push({ path: `$.overrides[${i}].path`, message: `carga inexistente: "${loadId}"` });
      } else {
        ld[prop] = ov.value;
      }
      continue;
    }
    const parts = path.split('.');
    let cur = cfg;
    for (let k = 0; k < parts.length - 1; k++) {
      if (!cur || typeof cur !== 'object') break;
      cur = cur[parts[k]];
    }
    if (cur && typeof cur === 'object') {
      cur[parts[parts.length - 1]] = ov.value;
    } else {
      errors.push({ path: `$.overrides[${i}].path`, message: `no se pudo resolver la ruta "${path}"` });
    }
  }
  if (errors.length > 0) return { ok: false, plantCfg: null, errors };
  const val = validatePlant(cfg);
  if (!val.ok) return { ok: false, plantCfg: null, errors: val.errors };
  return { ok: true, plantCfg: cfg, errors: [] };
}

function extractMetric(metric, { summary, tariffCost, snapshot }) {
  if (!summary) return null;
  const pm00 = summary.energy?.meters?.['PM-00'];
  const sumMt = summary.energy?.meters?.['SUM-MT'];
  const prod = summary.production;
  const ext = summary.extremes ?? {};

  const calcPfMean = (m) => {
    if (!m || !(m.eP_kWh > 0)) return null;
    const qNet = Math.max(0, m.eQind_kvarh - m.eQcap_kvarh);
    const s = Math.hypot(m.eP_kWh, qNet);
    return s > 0 ? m.eP_kWh / s : null;
  };

  switch (metric) {
    case 'pfMean_PM00':
      return calcPfMean(pm00);
    case 'pfMean_SUMMT':
      return calcPfMean(sumMt);
    case 'maxDemand_PM00_kW':
      return pm00?.maxDemand_kW ?? null;
    case 'maxDemandPunta_SUMMT_kW':
      return sumMt?.maxDemandPunta_kW ?? null;
    case 'eP_PM00_kWh':
      return pm00?.eP_kWh ?? null;
    case 'eP_SUMMT_kWh':
      return sumMt?.eP_kWh ?? null;
    case 'qExcess_SUMMT_kvarh':
      return tariffCost?.energy?.qExcess_kvarh ?? null;
    case 'productionActual':
      return prod?.actualTotal ?? null;
    case 'productionCompliance_pct': {
      // Cumplimiento respecto a la producción solicitada en horas productivas (excluyendo ventanas CIP/mant. esperadas)
      const reqTotal = prod?.requestedTotal ?? 0;
      const actTotal = prod?.actualTotal ?? 0;
      if (!(reqTotal > 0)) return 100;
      return (100 * actTotal) / reqTotal;
    }
    case 'ide_PM00':
      return prod?.ide_PM00_kWh_per_unit ?? null;
    case 'ide_SUMMT':
      return prod?.ide_SUMMT_kWh_per_unit ?? null;
    case 'tariffTotal_S':
      return tariffCost?.costs?.total_S ?? null;
    case 'maxT1Loading_pct':
      return ext.maxT1Loading_pct ?? snapshot?.branches?.T1?.loading_pct ?? null;
    case 'minBusVoltage_pu':
      return ext.minBusVoltage_pu ?? snapshot?.buses?.TG?.v_pu ?? null;
    case 'tripsCount':
      return ext.tripsCount ?? 0;
    case 'criticalAlarmsActive':
      return (summary.alarms?.active ?? []).filter((a) => a.severity === 'critica').length;
    default:
      return null;
  }
}

function checkOperator(actual, operator, value, maxValue) {
  if (typeof actual !== 'number' || !Number.isFinite(actual)) return false;
  if (operator === '<=') return actual <= value + 1e-9;
  if (operator === '>=') return actual >= value - 1e-9;
  if (operator === '==') return Math.abs(actual - value) <= 1e-6;
  if (operator === 'between') return actual >= value - 1e-9 && actual <= maxValue + 1e-9;
  return false;
}

/**
 * Evalúa los objetivos verificables de un reto sobre los resultados reales del motor.
 */
export function evaluateChallengeObjectives(scenario, { summary, status, cancelled, tariff = DEFAULT_TARIFF, tariffCost = null, snapshot = null, modeOverride = null } = {}) {
  const capCheck = checkChallengeCapabilities(scenario);
  if (!capCheck.ok) {
    return {
      ok: false,
      blockedByCapability: true,
      unsupportedCapabilities: capCheck.unsupported,
      message: `Reto bloqueado (U03): requiere capacidades aún no implementadas en el motor (${capCheck.unsupported.join(', ')}).`,
      mode: modeOverride ?? scenario?.challenge?.mode ?? 'libre',

      passedCount: 0,
      totalCount: 0,
      passedAll: false,
      results: [],
    };
  }

  const ch = scenario?.challenge ?? null;
  const mode = modeOverride ?? ch?.mode ?? 'libre';
  const tc = tariffCost ?? (summary ? calculateTariffCost(summary.energy, summary.production, tariff) : null);
  const prodUnit = summary?.production?.unit ?? 'u';
  const objectives = Array.isArray(ch?.objectives) ? ch.objectives : [];

  const complete = !cancelled && (!status || status === 'completada') &&
    (!summary?.status || summary.status === 'completada') &&
    (!scenario.duration_s || (summary?.t_s === scenario.duration_s &&
      summary.energy.validSeconds === scenario.duration_s && summary.energy.unintegratedSeconds === 0));
  const results = objectives.map((obj) => {
    const meta = SUPPORTED_OBJECTIVE_METRICS[obj.metric] ?? { label: obj.metric, unit: '', decimals: 2 };
    const actual = extractMetric(obj.metric, { summary, tariffCost: tc, snapshot });
    const passed = complete && !(obj.metric === 'tariffTotal_S' && tc?.partial) && checkOperator(actual, obj.operator, obj.value, obj.maxValue);
    let unit = meta.unit;
    if (obj.metric === 'productionActual') unit = prodUnit;
    else if (obj.metric === 'ide_PM00' || obj.metric === 'ide_SUMMT') unit = `kWh/${prodUnit}`;
    return {
      id: obj.id,
      label: obj.label ?? meta.label,
      metric: obj.metric,
      operator: obj.operator,
      target: obj.value,
      maxValue: obj.maxValue ?? null,
      unit,
      decimals: meta.decimals,
      actual,
      passed,
    };
  });

  const passedCount = results.filter((r) => r.passed).length;


  return {
    ok: true,
    blockedByCapability: false,
    unsupportedCapabilities: [],
    mode,

    passedCount,
    totalCount: results.length,
    complete,
    passedAll: complete && results.length > 0 && passedCount === results.length,
    results,
  };
}
