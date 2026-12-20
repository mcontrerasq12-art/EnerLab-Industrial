// EnerLab Industrial — ejecución por lotes de periodos (24 h, 7 d, 30 d), construcción de sesiones y paquetes exportables.
// Compatible con navegador, Web Worker y Node.js (sin dependencias de Node ni DOM).

import { createSimulation, ENGINE_VERSION, parseIsoLima_s } from '../core/index.js';
import { calculateTariffCost, DEFAULT_TARIFF } from '../core/tariff.js';
import { createAggregateCollector } from './aggregates.js';
import { buildHistoryCSV } from './export-csv.js';
import { buildXLSXWorkbook } from './export-xlsx.js';
import { buildExportJSON } from './export-json.js';
import { formatDateLima, formatTimeLima } from '../format/datetime.js';
import { METER_LABELS } from '../format/labels.js';

/** Hash determinista de 64 bits (FNV-1a doble) en hexadecimal para configHash en navegador y Node. */
export function deterministicHash(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function samplingInfo(rows) {
  let min_s = Infinity, max_s = 0;
  for (let i = 1; i < rows.length; i++) {
    const dt = rows[i].t_s - rows[i-1].t_s;
    min_s = Math.min(min_s, dt);
    max_s = Math.max(max_s, dt);
  }
  return { min_s: rows.length > 1 ? min_s : null, max_s: max_s || null };
}

/** Convierte un StepResult en una muestra compacta para IndexedDB, gráficos y exportaciones. */
export function compactSample(res) {
  const pm = {};
  for (const [id, m] of Object.entries(res.meters)) {
    pm[id] = { p: m.p_kW, q: m.q_kvar, i: m.i_A, v: m.vLL_V, pf: m.pf };
  }
  return {
    t_s: res.t_s,
    epoch_s: res.epoch_s,
    vTG: res.buses.TG.vLL_V,
    pPM00: res.meters['PM-00'].p_kW,
    qPM00: res.meters['PM-00'].q_kvar,
    pfPM00: res.meters['PM-00'].pf,
    pSUMMT: res.meters['SUM-MT'].p_kW,
    qSUMMT: res.meters['SUM-MT'].q_kvar,
    pfSUMMT: res.meters['SUM-MT'].pf,
    iPM00: res.meters['PM-00'].i_A,
    t1Load: res.branches.T1.loading_pct,
    steps: res.bank.stepsOn,
    qBank: res.bank.q_kvar,
    temp_C: res.environment?.temp_C ?? null,
    prodReq: res.production?.requested_per_h ?? null,
    prodAct: res.production?.actual_per_h ?? null,
    meters: pm,
  };
}

/**
 * Ejecuta una simulación de periodo completo (24 h, 7 días, 30 días u otro) por lotes,
 * conservando cada paso eléctrico (T03), integrando energía y generando agregados horarios/diarios.
 * Soporta `onProgress(frac, t_s, duration_s)` y cancelación cooperativa `shouldCancel()`.
 */
export async function runPeriodSession(model, opts = {}) {
  const scenario = opts.scenario;
  const duration_s = opts.duration_s ?? scenario.duration_s;
  const step_s = opts.step_s ?? scenario.step_s ?? 10;
  const defaultLog = duration_s > 86400 ? Math.max(60, scenario.logInterval_s ?? 60) : (scenario.logInterval_s ?? 60);
  const logInterval_s = opts.logInterval_s ?? defaultLog;
  const chunk_s = opts.chunk_s ?? 3600; // 1 hora simulada por lote
  if (!Number.isInteger(chunk_s) || chunk_s < 1 || !Number.isInteger(logInterval_s) ||
      logInterval_s < step_s || logInterval_s % step_s !== 0) throw new Error('Intervalo incompatible con el paso eléctrico');
  const yieldToLoop = opts.yieldToLoop ?? false;
  const startEpoch_s = parseIsoLima_s(scenario.start);
  const configHash = opts.configHash ?? deterministicHash(JSON.stringify(opts.plantCfg ?? model));

  // Tras los tramos originales, retomar el perfil semanal sin borrar el primer día.
  const productionProfileFrom_s = scenario.productionProfileFrom_s ??
    (scenario.requestedProduction?.length && duration_s > scenario.duration_s ? scenario.duration_s : undefined);
  const effectiveScenario = { ...scenario, duration_s, step_s, logInterval_s, productionProfileFrom_s };
  const tariff = { ...DEFAULT_TARIFF, ...opts.tariff };
  const sim = createSimulation(model, {
    scenario: effectiveScenario,
    peakHours: tariff.peakHours,
    bankMode: opts.bankMode,
    bankController: opts.bankController,
    useProfiles: opts.useProfiles ?? true,
    disableCip: opts.disableCip ?? false,
  });

  // Reproducir las órdenes tras resolver cada instante, en orden de llegada.
  const actions = [...(opts.extraCommands ?? [])].sort((a,b) => (a.t_s ?? 0) - (b.t_s ?? 0));
  let next = 0;
  function applyDue() {
    while (next < actions.length && (actions[next].t_s ?? 0) <= sim.t_s) sim.enqueue(actions[next++]);
  }
  const services = Object.fromEntries(model.processes.filter(p => p.critical).map(p => [p.id, []]));
  const agg = createAggregateCollector(startEpoch_s);
  const samples = [];
  const tStart = performance.now();
  let cancelled = false;
  function sample(res) {
    if (res.t_s % logInterval_s !== 0 && res.t_s !== duration_s) return;
    if (samples.at(-1)?.t_s === res.t_s) samples.pop();
    samples.push(compactSample(res));
  }
  function integrate(prev, t0, dt) {
    agg.addStep(prev, t0, dt);
    // Comparar disponibilidad por tramos, incluso en paradas sin producción.
    for (const id in services) {
      const avail = prev.production.availability[id].avail;
      if (services[id].at(-1)?.[1] !== avail) services[id].push([t0, avail]);
    }
  }
  applyDue();
  sample(sim.current);
  for (let target = Math.min(chunk_s, duration_s); sim.t_s < duration_s && !sim.paused; target = Math.min(target + chunk_s, duration_s)) {
    if (opts.shouldCancel?.()) {
      cancelled = true;
      break;
    }
    while (sim.t_s < target && !sim.paused) {
      const limit = Math.min(target, actions[next]?.t_s ?? Infinity);
      if (!Number.isInteger(limit) || limit <= sim.t_s) throw new Error('Tiempo de maniobra inválido');
      sim.runUntil(limit, { sampleInterval_s: logInterval_s, onStep: integrate, onSample: sample });
      if (!sim.paused && actions[next]?.t_s === sim.t_s) {
        applyDue();
        sample(sim.current);
      }
    }
    opts.onProgress?.(Math.min(1, sim.t_s / duration_s), sim.t_s, duration_s);
    if (yieldToLoop) await new Promise((r) => setTimeout(r, 0));
  }

  const elapsedMs = performance.now() - tStart;
  const { hourly, daily } = agg.finalize();
  const summary = sim.summary();
  const status = cancelled ? 'cancelada' : !sim.current.converged ? 'interrumpida' :
    summary.t_s === duration_s && summary.energy.validSeconds === duration_s &&
    summary.energy.unintegratedSeconds === 0 ? 'completada' : 'incompleta';
  summary.status = status;
  summary.services = services;
  summary.tariff = tariff;
  summary.conditions = {
    plantId: model.plantId, configHash, seed: scenario.seed, startIso: scenario.start, duration_s, step_s,
    profile: summary.profileMode, productionProfileFrom_s, requestedProduction: scenario.requestedProduction ?? [],
    useProfiles: opts.useProfiles ?? true, disableCip: opts.disableCip ?? false,
    external: [...(scenario.events ?? []), ...actions].filter(e => !e.type.startsWith('bank.')),
  };
  const tariffCost = calculateTariffCost(summary.energy, summary.production, tariff, status);

  const sessionId = opts.sessionId ?? `ses_${model.plantId}_${opts.workMode ?? opts.groupNumber ?? "individual"}_${Date.now()}_${scenario.seed}`;
  const session = {
    schemaVersion: '1.0.0',
    appVersion: '1.0.0',
    engineVersion: ENGINE_VERSION,
    sessionId,
    createdAt: new Date().toISOString(),
    includePersonalData: false,
    title: opts.title ?? `${scenario.title} (${(duration_s / 3600).toFixed(0)} h)`,
    plantId: model.plantId,
    plantName: model.name ?? model.plantId,
    productionUnit: model.production?.unit ?? 'L',
    groupNumber: opts.groupNumber ?? null,
    workMode: opts.workMode ?? (opts.groupNumber ? 'grupal' : 'individual'),
    mode: opts.mode ?? scenario.challenge?.mode ?? 'libre',
    scenarioId: scenario.scenarioId ?? 'personalizado',
    configVersion: model.configVersion,
    configHash,
    scenario: effectiveScenario,
    seed: scenario.seed,
    start: scenario.start,
    startEpoch_s,
    duration_s,
    step_s,
    interval_s: logInterval_s,
    sampling: samplingInfo(samples),
    cancelled,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    status,
    executed_s: summary.t_s,
    actions,
    controls: opts.controls ?? [],
    replay: Boolean(opts.replay),
    observed: opts.observed ?? null,
    resultKind: !opts.observed ? 'periodo' :
      status !== 'completada' || opts.observed.status === 'interrumpida' ? 'incompleta' :
      opts.observed.status === 'completada' && opts.observed.t_s === duration_s ? 'efectivo' : 'proyeccion',
    summary,
    tariffCost,
    challengeResult: status === 'completada' ? opts.challengeResult ?? null : null,
    counts: {
      samples: samples.length,
      hourly: hourly.length,
      daily: daily.length,
      events: sim.events.length,
      alarms: sim.alarms.all.length,
    },
  };

  return {
    session,
    samples,
    hourly,
    daily,
    events: sim.events.map((e) => ({ ...e })),
    alarms: sim.alarms.all.map((a) => ({ ...a })),
  };
}

/** Columnas dinámicas para exportación adaptadas a la unidad productiva de cada planta. */
export function getSampleExportColumns(prodUnit = 'L') {
  return [
    { key: 'v_TG', label: 'Tensión Barra TG', unit: 'V', source: 'TG', decimals: 1, get: (r) => r.vTG },
    { key: 'p_PM00', label: `P ${METER_LABELS['PM-00']}`, unit: 'kW', source: 'PM-00', decimals: 2, get: (r) => r.pPM00 },
    { key: 'q_PM00', label: `Q ${METER_LABELS['PM-00']}`, unit: 'kvar', source: 'PM-00', decimals: 2, get: (r) => r.qPM00 },
    { key: 'i_PM00', label: `I ${METER_LABELS['PM-00']}`, unit: 'A', source: 'PM-00', decimals: 1, get: (r) => r.iPM00 },
    { key: 'pf_PM00', label: `FP ${METER_LABELS['PM-00']}`, unit: '', source: 'PM-00', decimals: 2, get: (r) => r.pfPM00 },
    { key: 'p_SUMMT', label: `P ${METER_LABELS['SUM-MT']}`, unit: 'kW', source: 'SUM-MT', decimals: 2, get: (r) => r.pSUMMT },
    { key: 'q_SUMMT', label: `Q ${METER_LABELS['SUM-MT']}`, unit: 'kvar', source: 'SUM-MT', decimals: 2, get: (r) => r.qSUMMT },
    { key: 'pf_SUMMT', label: `FP ${METER_LABELS['SUM-MT']}`, unit: '', source: 'SUM-MT', decimals: 2, get: (r) => r.pfSUMMT },
    { key: 't1_load', label: 'Cargabilidad T1', unit: '%', source: 'T1', decimals: 1, get: (r) => r.t1Load },
    { key: 'bc_steps', label: 'Banco BC1 etapas', unit: '', source: 'BC1', decimals: 0, get: (r) => r.steps },
    { key: 'bc_q', label: 'Banco BC1 Q efectiva', unit: 'kvar', source: 'BC1', decimals: 2, get: (r) => r.qBank },
    { key: 'temp_C', label: 'Temperatura ambiente', unit: '°C', source: 'ENV', decimals: 1, get: (r) => r.temp_C },
    { key: 'prod_act', label: 'Producción realizada', unit: `${prodUnit}/h`, source: 'PROD', decimals: 1, get: (r) => r.prodAct },
  ];
}

export function getAggregateExportColumns(prodUnit = 'L') {
  return [
    { key: 'eP_PM00', label: `Energía activa ${METER_LABELS['PM-00']}`, unit: 'kWh', source: 'PM-00', decimals: 2, get: (r) => r.eP_PM00_kWh },
    { key: 'eP_SUMMT', label: `Energía activa ${METER_LABELS['SUM-MT']}`, unit: 'kWh', source: 'SUM-MT', decimals: 2, get: (r) => r.eP_SUMMT_kWh },
    { key: 'eQind_PM00', label: 'Reactiva inductiva PM-00', unit: 'kvarh', source: 'PM-00', decimals: 2, get: (r) => r.eQind_PM00_kvarh },
    { key: 'eQcap_PM00', label: 'Reactiva capacitiva PM-00', unit: 'kvarh', source: 'PM-00', decimals: 2, get: (r) => r.eQcap_PM00_kvarh },
    { key: 'pAvg', label: 'Potencia media PM-00', unit: 'kW', source: 'PM-00', decimals: 2, get: (r) => r.pAvg_kW },
    { key: 'pMax', label: 'Potencia máxima PM-00', unit: 'kW', source: 'PM-00', decimals: 2, get: (r) => r.pMax_kW },
    { key: 'vAvg', label: 'Tensión media TG', unit: 'V', source: 'TG', decimals: 1, get: (r) => r.vAvg_V },
    { key: 'lossP', label: 'Pérdidas activas', unit: 'kWh', source: 'RED', decimals: 2, get: (r) => r.lossP_kWh },
    { key: 'prodAct', label: 'Producción real', unit: prodUnit, source: 'PROD', decimals: 1, get: (r) => r.prodActual },
    { key: 'ide', label: 'IDE PM-00', unit: `kWh/${prodUnit}`, source: 'PROD', decimals: 3, get: (r) => r.ide_kWh_per_unit },
  ];
}

export const SAMPLE_EXPORT_COLUMNS = getSampleExportColumns('L');
export const AGGREGATE_EXPORT_COLUMNS = getAggregateExportColumns('L');

/** Construye CSV de muestras o agregados para un paquete de sesión. */
export function exportBundleCSV(bundle, view = 'samples') {
  const s = bundle.session;
  const unit = s.productionUnit ?? s.summary?.production?.unit ?? 'L';
  const rows = view === 'daily' ? bundle.daily : view === 'hourly' ? bundle.hourly : bundle.samples;
  const columns = view === 'samples' ? getSampleExportColumns(unit) : getAggregateExportColumns(unit);
  const interval_s = view === 'daily' ? 86400 : view === 'hourly' ? 3600 : s.interval_s;
  return buildHistoryCSV({
    meta: {
      plantId: s.plantId,
      configVersion: s.configVersion,
      configHash: s.configHash,
      engineVersion: s.engineVersion,
      scenarioId: s.scenario?.scenarioId,
      origin: s.resultKind === 'proyeccion' ? 'Proyección sin calificación' : s.resultKind === 'efectivo' ? 'Resultado efectivo' : 'Simulación de periodo',
      observed_s: s.observed?.t_s ?? 'N/D',
      effective: view === 'samples' && s.sampling?.min_s ? s.sampling.min_s + '–' + s.sampling.max_s : interval_s,
      seed: s.seed,
      interval_s,
      startEpoch_s: s.startEpoch_s,
    },
    columns,
    rows,
  });
}

/** Construye JSON conforme a export.schema.json para un paquete de sesión. */
export function exportBundleJSON(bundle, view = 'samples') {
  const s = bundle.session;
  const unit = s.productionUnit ?? s.summary?.production?.unit ?? 'L';
  const rows = view === 'daily' ? bundle.daily : view === 'hourly' ? bundle.hourly : bundle.samples;
  const columns = view === 'samples' ? getSampleExportColumns(unit) : getAggregateExportColumns(unit);
  const interval_s = view === 'daily' ? 86400 : view === 'hourly' ? 3600 : s.interval_s;
  return buildExportJSON({
    meta: {
      engineVersion: s.engineVersion,
      plantId: s.plantId,
      configHash: s.configHash,
      seed: s.seed,
      start: s.start,
      status: s.status,
      resultKind: s.resultKind,
      observed_s: s.observed?.t_s,
      sampling: view === 'samples' ? samplingInfo(rows) : { min_s:interval_s, max_s:interval_s },
      interval_s,
    },
    aggregation: view === 'samples' ? 'muestra' : 'integral',
    columns,
    rows: rows.map((r) => ({ ...r, t_s: r.t_s ?? (r.startEpoch_s - s.startEpoch_s) })),
    events: bundle.events ?? [],
  });
}

/** Construye libro XLSX con celdas numéricas reales y hojas Metadatos, Resumen diario, Resumen horario y Datos. */
export function exportBundleXLSX(bundle, tariffCost = null) {
  const s = bundle.session;
  const tc = tariffCost ?? s.tariffCost;
  const unit = s.productionUnit ?? s.summary?.production?.unit ?? 'L';
  const num = (v, decimals = 2) => ({ type: 'num', v, decimals });

  const stride = Math.max(1, Math.ceil(bundle.samples.length / 15000));
  const sampleSlice = stride > 1 ? bundle.samples.filter((_, i) => i % stride === 0) : bundle.samples;
  const effective = samplingInfo(sampleSlice);
  const metaRows = [
    ['Campo', 'Valor'],
    ['Aplicación', 'EnerLab Industrial – Electricidad Industrial TECSUP'],
    ['Versión del motor', s.engineVersion],
    ['Planta', s.plantName ?? s.plantId],
    ['Trabajo', s.workMode === 'grupal' ? 'En equipo' : 'Individual'],
    ['Modalidad', s.mode ?? 'libre'],
    ['Configuración / Hash', `${s.configVersion} (${s.configHash})`],
    ['Escenario', s.scenario?.scenarioId ?? 'personalizado'],
    ['Fecha inicial (reloj virtual -05:00)', s.start],
    ['Duración [h]', num(s.duration_s / 3600, 2)],
    ['Semilla determinista', num(s.seed, 0)],
    ['Paso eléctrico [s]', num(s.step_s, 0)],
    ['Intervalo de registro [s]', num(s.interval_s, 0)],
    ['Origen', s.resultKind === 'proyeccion' ? 'Proyección sin calificación' : s.resultKind === 'efectivo' ? 'Resultado efectivo' : 'Simulación de periodo'],
    ['Tiempo alcanzado por el usuario [s]', s.observed ? num(s.observed.t_s, 0) : 'N/D'],
    ['Estado de simulación', s.status ?? 'Sin verificar'],
    ['Tiempo ejecutado [s]', num(s.summary.t_s, 0)],
    ['Hoja Datos', stride > 1 ? 'Reducida · una de cada ' + stride + ' muestras. Puede omitir extremos.' : 'Completa'],
    ['Muestras exportadas / originales', sampleSlice.length + ' / ' + bundle.samples.length],
    ['Intervalo efectivo mínimo / máximo [s]', effective.min_s == null ? 'N/D' : effective.min_s + ' / ' + effective.max_s],
    ['Datos personales incluidos', 'No'],
    ['Energía activa PM-00 [kWh]', num(s.summary.energy.meters['PM-00'].eP_kWh, 2)],
    ['Energía activa SUM-MT [kWh]', num(s.summary.energy.meters['SUM-MT'].eP_kWh, 2)],
    ['Demanda máxima 15 min PM-00 [kW]', num(s.summary.energy.meters['PM-00'].maxDemand_kW, 2)],
    [`Producción real acumulada [${unit}]`, num(s.summary.production.actualTotal, 1)],
    [`IDE PM-00 [kWh/${unit}]`, num(s.summary.production.ide_PM00_kWh_per_unit, 3)],
  ];
  if (tc) {
    metaRows.push(
      ['Tarifa didáctica (no vigente)', tc.tariffName],
      ['Punto de facturación', tc.billingPoint],
      [tc.partial ? 'Costo parcial [S/]' : 'Costo del periodo completo [S/]', num(tc.costs.total_S, 2)],
      ['Nota tarifaria', tc.periodLabel]
    );
  }

  const mapTable = (rows, cols) => [
    ['Fecha [DD/MM/AAAA]', 'Hora virtual [HH:mm:ss]', 't [s]', ...cols.map((c) => (c.unit ? `${c.label} [${c.unit}]` : c.label))],
    ...rows.map((r) => {
      const ep = r.epoch_s ?? r.startEpoch_s;
      const tVal = r.t_s ?? (ep - s.startEpoch_s);
      return [
        formatDateLima(ep),
        formatTimeLima(ep),
        num(tVal, 0),
        ...cols.map((c) => num(c.get(r), c.decimals ?? 2)),
      ];
    }),
  ];


  return buildXLSXWorkbook([
    { name: 'Metadatos', rows: metaRows },
    { name: 'Resumen diario', rows: mapTable(bundle.daily ?? [], getAggregateExportColumns(unit)) },
    { name: 'Resumen horario', rows: mapTable(bundle.hourly ?? [], getAggregateExportColumns(unit)) },
    { name: 'Datos', rows: mapTable(sampleSlice, getSampleExportColumns(unit)) },
  ]);
}
