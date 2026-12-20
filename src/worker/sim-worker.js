// EnerLab Industrial — Web Worker adaptador del motor puro (tiempo real + lotes 24 h / 7 d / 30 d + comparación P-8).
// Sin lógica de ingeniería propia ni DOM; invoca exclusivamente src/core/ y src/storage/session.js.

import { compileModel, createSimulation, validateScenario, applyScenarioOverrides } from '../core/index.js';
import { compactSample, deterministicHash } from '../storage/session.js';
import { batch, comparePeriods, buildModelMeta, liveSummary } from '../storage/jobs.js';

let model = null;
let sim = null;
let baseCfg = null;
let lastCfg = null;
let lastScenario = null;
let configHash = '';
let history = [];
let cancelBatchFlag = false;
const MAX_HISTORY = 360;

function pushHistory(res) {
  if (!res || !res.converged) return;
  const pt = compactSample(res);
  const last = history[history.length - 1];
  if (last && last.t_s === pt.t_s) {
    history[history.length - 1] = pt;
    return;
  }
  history.push(pt);
  if (history.length > MAX_HISTORY) history.shift();
}

function emitSnapshot(extra = {}) {
  if (!sim) return;
  const sum = sim.summary();
  postMessage({
    type: 'snapshot',
    snapshot: sum.lastResult,
    summary: liveSummary(sim, sum),
    history,
    configHash,
    scenario: lastScenario,
    ...extra,
  });
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  try {
    if (msg.type === 'init') {
      baseCfg = msg.plantCfg;
      lastScenario = msg.scenario;
      const ovRes = applyScenarioOverrides(baseCfg, lastScenario);
      if (!ovRes.ok) {
        postMessage({ type: 'error', message: 'Overrides de escenario inválidos', errors: ovRes.errors });
        return;
      }
      lastCfg = ovRes.plantCfg;
      configHash = deterministicHash(JSON.stringify(lastCfg));
      const comp = compileModel(lastCfg);
      if (!comp.ok) {
        postMessage({ type: 'error', errors: comp.errors });
        return;
      }
      model = comp.model;
      const vs = validateScenario(lastScenario, model);
      if (!vs.ok) {
        postMessage({ type: 'error', errors: vs.errors });
        return;
      }
      sim = createSimulation(model, { scenario: lastScenario, speed: msg.speed ?? 60 });
      history = [];
      pushHistory(sim.current);
      postMessage({
        type: 'ready',
        configHash,
        modelMeta: buildModelMeta(model, configHash),
      });
      emitSnapshot();
      return;
    }

    if (msg.type === 'cancel-batch') {
      cancelBatchFlag = true;
      return;
    }

    if (!sim || !model) return;

    if (msg.type === 'tick') {
      const steps = sim.advanceRealTime(msg.realDt_s ?? 1);
      for (const r of steps) pushHistory(r);
      emitSnapshot({ executedSteps: steps.length });
      return;
    }

    if (msg.type === 'step') {
      const r = sim.step();
      pushHistory(r);
      emitSnapshot({ executedSteps: 1 });
      return;
    }

    if (msg.type === 'command') {
      const evRec = sim.enqueue(msg.command);
      pushHistory(sim.current);
      emitSnapshot({ lastCommandEvent: evRec });
      return;
    }

    if (msg.type === 'pause') { sim.pause(); emitSnapshot(); return; }
    if (msg.type === 'resume') { sim.resume(); emitSnapshot(); return; }
    if (msg.type === 'speed') { sim.setSpeed(msg.speed); emitSnapshot(); return; }

    if (msg.type === 'reset') {
      if (msg.scenario) {
        const ovRes = applyScenarioOverrides(baseCfg, msg.scenario);
        if (!ovRes.ok) {
          postMessage({ type: 'error', message: 'Overrides de escenario inválidos', errors: ovRes.errors });
          return;
        }
        const comp = compileModel(ovRes.plantCfg);
        if (!comp.ok) {
          postMessage({ type: 'error', message: 'Planta inválida tras overrides', errors: comp.errors });
          return;
        }
        const vs = validateScenario(msg.scenario, comp.model);
        if (!vs.ok) {
          postMessage({ type: 'error', message: 'Escenario inválido', errors: vs.errors });
          return;
        }
        lastCfg = ovRes.plantCfg;
        configHash = deterministicHash(JSON.stringify(lastCfg));
        model = comp.model;
        lastScenario = msg.scenario;
      }
      sim = createSimulation(model, { scenario: lastScenario, speed: msg.speed ?? 60 });
      history = [];
      pushHistory(sim.current);
      emitSnapshot({ modelMeta: buildModelMeta(model, configHash) });
      return;
    }

    if (msg.type === 'run-batch' || msg.type === 'run-compare') {
      cancelBatchFlag = false;
      const opts = { ...msg, configHash, shouldCancel: () => cancelBatchFlag };
      const scenario = msg.scenario ?? lastScenario;
      if (msg.type === 'run-batch') {
        const bundle = await batch(model, sim, scenario, {
          ...opts, onProgress: (fraction,t_s,duration_s) =>
            postMessage({ type:'batch-progress', jobId:msg.jobId, fraction,t_s,duration_s }),
        });
        postMessage({ type:'batch-done', jobId:msg.jobId, bundle });
      } else {
        const result = await comparePeriods(model, scenario, {
          ...opts, onProgress: p => postMessage({ type:'compare-progress', ...p }),
        });
        postMessage(result ? { type:'compare-done', ...result } : { type:'compare-cancelled', jobId:msg.jobId });
      }
    }
  } catch (err) {
    postMessage({ type: 'error', jobId: msg.jobId, message: err?.message ?? String(err) });
  }
};
