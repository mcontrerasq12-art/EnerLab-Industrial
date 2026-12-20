// EnerLab Industrial — exportación JSON versionada (históricos según export.schema.json y escenarios).
// Números estándar de máquina (sin localización); excluye datos personales por defecto (X01).

import { ENGINE_VERSION } from '../core/version.js';

/** Construye objeto JSON conforme a docs/schemas/export.schema.json. */
export function buildExportJSON({ meta, aggregation = 'muestra', columns, rows, events = [] }) {
  return {
    schemaVersion: '1.0.0',
    engineVersion: meta.engineVersion ?? ENGINE_VERSION,
    plantId: meta.plantId,
    configHash: meta.configHash,
    seed: meta.seed,
    start: meta.start,
    interval_s: meta.interval_s,
    sampling: meta.sampling,
    status: meta.status,
    resultKind: meta.resultKind,
    observed_s: meta.observed_s,
    reduced: false,
    clock: 'virtual',
    aggregation,
    columns: columns.map((c) => ({ key: c.key, label: c.label, unit: c.unit ?? '', source: c.source ?? 'SIM' })),
    rows: rows.map((r) => {
      const nd = {};
      const values = columns.map((c) => {
        const v = c.get(r);
        if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) {
          if (c.ndCode) nd[c.key] = c.ndCode(r);
          return null;
        }
        return v;
      });
      return { t_s: r.t_s ?? 0, values, nd };
    }),
    events,
    includesPersonalData: false,
  };
}

/** Exporta un escenario limpio sin datos personales (conforme a scenario.schema.json). */
function buildScenarioJSON(scenario) {
  const clean = {
    schemaVersion: scenario.schemaVersion ?? '1.0.0',
    scenarioId: scenario.scenarioId,
    plantId: scenario.plantId,
    plantConfigVersion: scenario.plantConfigVersion,
    title: scenario.title,
    description: scenario.description ?? '',
    start: scenario.start,
    duration_s: scenario.duration_s,
    seed: scenario.seed,
    step_s: scenario.step_s ?? 10,
    logInterval_s: scenario.logInterval_s ?? 60,
    requestedProduction: scenario.requestedProduction ?? [],
    overrides: scenario.overrides ?? [],
    events: scenario.events ?? [],
  };
  if (scenario.productionProfileFrom_s != null) clean.productionProfileFrom_s = scenario.productionProfileFrom_s;
  if (scenario.tariffRef) clean.tariffRef = scenario.tariffRef;
  if (scenario.profileMode) clean.profileMode = scenario.profileMode;
  if (scenario.challenge) clean.challenge = scenario.challenge;
  if (scenario.tariff) clean.tariff = scenario.tariff;
  return clean;
}

// Contrato de intercambio. Solo campos operativos, textos públicos y objetivos medibles.
const pick = (obj, keys) => Object.fromEntries(keys.split(' ')
  .filter(key => obj?.[key] !== undefined && (obj[key] === null || ['boolean','string','number'].includes(typeof obj[key])))
  .map(key => [key, obj[key]]));

export function shareScenario(scenario, tariff = scenario.tariff) {
  const sc = buildScenarioJSON(scenario);
  const result = pick(sc, 'schemaVersion scenarioId plantId plantConfigVersion title description start duration_s seed step_s logInterval_s profileMode productionProfileFrom_s tariffRef');
  result.requestedProduction = sc.requestedProduction.map(r => pick(r, 'from_s rate_per_h'));
  result.overrides = sc.overrides.map(o => pick(o, 'path value'));
  result.events = sc.events.map(e => ({
    ...pick(e, 't_s type target'),
    params: pick(e.params, 'vPu steps mode meter targetPf x u state rate_per_h releaseManual alarmId'),
  }));
  if (sc.challenge) {
    const c = sc.challenge;
    result.challenge = {
      mode: typeof c.mode === 'string' ? c.mode : 'guiado',
      requires: Array.isArray(c.requires) ? c.requires.filter(v => typeof v === 'string') : [],
      objectives: (c.objectives ?? []).map(o => pick(o, 'id label metric operator value maxValue')),
    };
  }
  if (tariff) result.tariff = pick(tariff, 'billingPoint demandBasis t_HP_S_per_kWh t_FP_S_per_kWh t_D_S_per_kW alpha t_Q_S_per_kvarh');
  return result;
}
