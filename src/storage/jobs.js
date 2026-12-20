// Rutas idénticas para el trabajador y el respaldo en el hilo principal.
import { compareScenarios } from '../core/comparison.js';
import { runPeriodSession } from './session.js';

function findCriticalFeederBreaker(m) {
  const critProc = m.processes.find((p) => p.critical);
  const critLoad = critProc ? m.loads.find((l) => l.process === critProc.id) : m.loads[0];
  const br = critLoad ? m.branches.find((b) => b.id === critLoad.feeder) : null;
  return br?.breaker ?? 'Q-A02';
}

export function batch(model, sim, scenario, opts) {
  // Congelar la cobertura al recibir la orden en el reloj del motor.
  const replay = opts.replay ? {
    observed: liveSummary(sim, sim.summary()),
    duration_s: scenario.duration_s,
    extraCommands: sim.actions,
    controls: sim.controls,
  } : {};
  return runPeriodSession(model, { ...opts, scenario, ...replay, yieldToLoop: true });
}

export async function comparePeriods(model, sc, opts) {
  const { variant = 'auto-pm00', duration_s = 86400, jobId, shouldCancel, onProgress } = opts;
  // Sustituir exclusivamente la estrategia del banco en ambas ramas.
  const events = (sc.events ?? []).filter(e => !['bank.mode','bank.steps'].includes(e.type));
  const common = {
    configHash: opts.configHash, tariff: opts.tariff, duration_s, shouldCancel,
    logInterval_s: Math.max(60, sc.logInterval_s ?? 60), yieldToLoop: true,
    scenario: { ...sc, events },
  };
  const base = await runPeriodSession(model, {
    ...common, bankMode: 'manual',
    extraCommands: [{ type:'bank.steps', target:model.bank.id, params:{steps:0}, t_s:0 }],
    onProgress: f => onProgress?.({ jobId, phase:'base', fraction:f / 2 }),
  });
  if (base.session.cancelled || shouldCancel?.()) return null;
  const target = findCriticalFeederBreaker(model);
  const optimized = await runPeriodSession(model, {
    ...common, bankMode:'auto',
    bankController:{ meter:variant === 'auto-summt' ? 'SUM-MT' : 'PM-00', targetPf:0.96 },
    extraCommands: variant === 'non-equivalent' ? [
      { t_s:3600, type:'breaker.open', target },
      { t_s:14400, type:'breaker.close', target },
    ] : [],
    onProgress: f => onProgress?.({ jobId, phase:'optimizada', fraction:0.5 + f / 2 }),
  });
  if (optimized.session.cancelled || shouldCancel?.()) return null;
  const comparison = compareScenarios(base.session, optimized.session, { tariff:opts.tariff });
  return { jobId, variant, duration_s, comparison };
}

export function buildModelMeta(m, hash) {
  return {
    plantId: m.plantId,
    name: m.name,
    configVersion: m.configVersion,
    configHash: hash,
    vBT_V: m.vBT_V,
    vMT_V: m.vMT_V,
    transformer: m.transformer,
    bank: m.bank,
    loads: m.loads,
    branches: m.branches,
    meters: m.meters,
    processes: m.processes,
    shifts: m.shifts,
    startMethods: m.startMethods,
    limits: m.limits,
    production: m.production,
    environment: m.environment,
    profile: m.profile,
  };
}

// Misma cobertura en ambos adaptadores. Una pausa del alumno permite continuar.
export function liveSummary(sim, sum) {
  const { t_s, isoTime, paused, seed, step_s, energy, production, alarms, extremes, lastResult } = sum;
  const duration_s = lastResult.clock.duration_s;
  const status = !lastResult.converged ? 'interrumpida' :
    t_s === duration_s && energy.validSeconds === duration_s ? 'completada' : 'incompleta';
  return {
    t_s, isoTime, paused, seed, step_s, energy, production, alarms, extremes, duration_s, status,
    alarmAll: sim.alarms.all.map(a => ({ ...a })),
    events: sim.events.slice(-120),
  };
}
