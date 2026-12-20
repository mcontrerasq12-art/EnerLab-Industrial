// EnerLab Industrial — puente UI ↔ Worker (con respaldo en hilo principal para tiempo real, lotes y comparación).
// La UI únicamente recibe resultados de este puente y envía comandos.

import { compileModel, createSimulation, validateScenario, applyScenarioOverrides } from '../core/index.js';
import { compactSample, deterministicHash } from '../storage/session.js';
import { batch, comparePeriods, buildModelMeta, liveSummary } from '../storage/jobs.js';

const MAX_HISTORY = 360;

export function createSimBridge({ onSnapshot, onError, onBatchProgress, onCompareProgress }) {
  let worker = null;
  let useWorker = false;
  let fallbackModel = null;
  let fallbackBaseCfg = null;
  let fallbackCfg = null;
  let fallbackSim = null;
  let fallbackScenario = null;
  let fallbackHistory = [];
  let configHash = '';
  let modelMeta = null;
  let timerId = null;
  let lastTickMs = null;
  let jobSeq = 0;
  let cancelFallback = false;
  const pendingJobs = new Map();

  function emitFallback(extra = {}) {
    if (!fallbackSim) return;
    const sum = fallbackSim.summary();
    onSnapshot({
      snapshot: sum.lastResult,
      summary: liveSummary(fallbackSim, sum),
      history: fallbackHistory,
      modelMeta,
      configHash,
      scenario: fallbackScenario,
      ...extra,
    });
  }

  function pushFallbackHistory(res) {
    if (!res || !res.converged) return;
    const pt = compactSample(res);
    const last = fallbackHistory[fallbackHistory.length - 1];
    if (last && last.t_s === pt.t_s) {
      fallbackHistory[fallbackHistory.length - 1] = pt;
      return;
    }
    fallbackHistory.push(pt);
    if (fallbackHistory.length > MAX_HISTORY) fallbackHistory.shift();
  }

  function startLoop() {
    stopLoop();
    lastTickMs = performance.now();
    timerId = setInterval(() => {
      const now = performance.now();
      const realDt_s = Math.min(2, (now - lastTickMs) / 1000);
      lastTickMs = now;
      if (useWorker && worker) {
        worker.postMessage({ type: 'tick', realDt_s });
      } else if (fallbackSim) {
        const steps = fallbackSim.advanceRealTime(realDt_s);
        for (const r of steps) pushFallbackHistory(r);
        if (steps.length > 0) emitFallback({ executedSteps: steps.length });
      }
    }, 1000);
  }

  function stopLoop() {
    cancelFallback = true;
    for (const job of pendingJobs.values()) job.resolve(null);
    pendingJobs.clear();
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  async function init(plantCfg, scenario, speed = 60) {
    stopLoop();
    if (worker) { worker.terminate(); worker = null; }
    useWorker = false;
    fallbackBaseCfg = plantCfg;
    fallbackScenario = scenario;
    const ovRes = applyScenarioOverrides(plantCfg, scenario);
    if (!ovRes.ok) {
      onError?.('Overrides de escenario inválidos', ovRes.errors);
      return false;
    }
    fallbackCfg = ovRes.plantCfg;
    configHash = deterministicHash(JSON.stringify(fallbackCfg));

    const comp = compileModel(fallbackCfg);
    if (!comp.ok) {
      onError?.('Configuración de planta inválida', comp.errors);
      return false;
    }
    fallbackModel = comp.model;
    const vs = validateScenario(scenario, comp.model);
    if (!vs.ok) {
      onError?.('Escenario inválido', vs.errors);
      return false;
    }

    modelMeta = buildModelMeta(comp.model, configHash);

    let workerReady = false;
    if (typeof Worker !== 'undefined') {
      try {
        worker = new Worker(new URL('../worker/sim-worker.js', import.meta.url), { type: 'module' });
        workerReady = await new Promise((resolve) => {
          const timeout = setTimeout(() => resolve(false), 2000);
          worker.onmessage = (ev) => {
            const d = ev.data || {};
            if (d.type === 'ready') {
              clearTimeout(timeout);
              modelMeta = d.modelMeta;
              configHash = d.configHash;
              resolve(true);
            } else if (d.type === 'snapshot') {
              if (d.modelMeta) modelMeta = d.modelMeta;
              onSnapshot({ ...d, modelMeta });
            } else if (d.type === 'batch-progress') {
              onBatchProgress?.(d);
            } else if (d.type === 'batch-done') {
              pendingJobs.get(d.jobId)?.resolve(d.bundle);
              pendingJobs.delete(d.jobId);
            } else if (d.type === 'compare-progress') {
              onCompareProgress?.(d);
            } else if (d.type === 'compare-done') {
              pendingJobs.get(d.jobId)?.resolve(d);
              pendingJobs.delete(d.jobId);
            } else if (d.type === 'compare-cancelled') {
              pendingJobs.get(d.jobId)?.resolve(null);
              pendingJobs.delete(d.jobId);
            } else if (d.type === 'error') {
              clearTimeout(timeout);
              pendingJobs.get(d.jobId)?.resolve(null);
              pendingJobs.delete(d.jobId);
              onError?.(d.message || 'Error en el motor', d.errors);
              resolve(false);
            }
          };
          worker.onerror = () => {
            for (const job of pendingJobs.values()) job.resolve(null);
            pendingJobs.clear();
            if (useWorker) onError?.('Trabajador interrumpido. Reinicie la planta.');
            clearTimeout(timeout);
            resolve(false);
          };
          worker.postMessage({ type: 'init', plantCfg, scenario, speed });
        });
      } catch {
        workerReady = false;
      }
    }

    if (workerReady) {
      useWorker = true;
    } else {
      if (worker) { worker.terminate(); worker = null; }
      fallbackSim = createSimulation(fallbackModel, { scenario: fallbackScenario, speed });
      fallbackHistory = [];
      pushFallbackHistory(fallbackSim.current);
      emitFallback();
    }
    startLoop();
    return true;
  }

  function sendCommand(command) {
    if (useWorker && worker) worker.postMessage({ type: 'command', command });
    else if (fallbackSim) {
      const evRec = fallbackSim.enqueue(command);
      pushFallbackHistory(fallbackSim.current);
      emitFallback({ lastCommandEvent: evRec });
    }
  }

  function stepOnce() {
    if (useWorker && worker) worker.postMessage({ type: 'step' });
    else if (fallbackSim) {
      const r = fallbackSim.step();
      pushFallbackHistory(r);
      emitFallback({ executedSteps: 1 });
    }
  }

  function pause() {
    if (useWorker && worker) worker.postMessage({ type: 'pause' });
    else if (fallbackSim) { fallbackSim.pause(); emitFallback(); }
  }

  function resume() {
    if (useWorker && worker) worker.postMessage({ type: 'resume' });
    else if (fallbackSim) { fallbackSim.resume(); emitFallback(); }
  }

  function setSpeed(speed) {
    if (useWorker && worker) worker.postMessage({ type: 'speed', speed });
    else if (fallbackSim) { fallbackSim.setSpeed(speed); emitFallback(); }
  }

  function reset(speed = 60, scenario = null) {
    if (scenario) {
      fallbackScenario = scenario;
      if (fallbackBaseCfg) {
        const ovRes = applyScenarioOverrides(fallbackBaseCfg, scenario);
        if (ovRes.ok) {
          const comp = compileModel(ovRes.plantCfg);
          if (comp.ok) {
            fallbackCfg = ovRes.plantCfg;
            configHash = deterministicHash(JSON.stringify(fallbackCfg));
            fallbackModel = comp.model;
            modelMeta = buildModelMeta(comp.model, configHash);
          }
        }
      }
    }
    if (useWorker && worker) worker.postMessage({ type: 'reset', speed, scenario });
    else if (fallbackModel) {
      fallbackSim = createSimulation(fallbackModel, { scenario: fallbackScenario, speed });
      fallbackHistory = [];
      pushFallbackHistory(fallbackSim.current);
      emitFallback();
    }
  }

  function cancelBatch() {
    cancelFallback = true;
    if (useWorker && worker) worker.postMessage({ type: 'cancel-batch' });
  }

  async function runBatch(opts = {}) {
    const jobId = ++jobSeq;
    if (useWorker && worker) {
      return new Promise((resolve) => {
        pendingJobs.set(jobId, { resolve });
        worker.postMessage({ type: 'run-batch', jobId, ...opts });
      });
    }
    cancelFallback = false;
    return batch(fallbackModel, fallbackSim, opts.scenario ?? fallbackScenario, {
      ...opts, configHash, shouldCancel: () => cancelFallback,
      onProgress: (fraction, t_s, duration_s) => onBatchProgress?.({ jobId, fraction, t_s, duration_s }),
    });
  }

  async function runCompare(opts = {}) {
    const jobId = ++jobSeq;
    if (useWorker && worker) {
      return new Promise((resolve) => {
        pendingJobs.set(jobId, { resolve });
        worker.postMessage({ type: 'run-compare', jobId, ...opts });
      });
    }
    cancelFallback = false;
    return comparePeriods(fallbackModel, opts.scenario ?? fallbackScenario, {
      ...opts, jobId, configHash, shouldCancel: () => cancelFallback, onProgress:onCompareProgress,
    });
  }

  function destroy() {
    stopLoop();
    if (worker) { worker.terminate(); worker = null; }
  }

  return {
    init,
    sendCommand,
    stepOnce,
    pause,
    resume,
    setSpeed,
    reset,
    runBatch,
    cancelBatch,
    runCompare,
    destroy,
    get modelMeta() { return modelMeta; },
    get model() { return fallbackModel; },
    get usingWorker() { return useWorker; },
  };
}
