// EnerLab Industrial — compilación del modelo de planta (inmutable) y estados de mando.
// Módulo puro: sin DOM ni almacenamiento. No lanza excepciones por datos inválidos.

import { SQRT3, c, C0 } from './units.js';
import { validatePlant } from './validation.js';

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o) && !(o instanceof Map) && !(o instanceof Set)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/**
 * Compila una configuración de planta validada.
 * Todo el flujo se resuelve referido a BT (tensión secundaria nominal de T1) con
 * relación de transformación ideal; las magnitudes MT se obtienen con `scale`.
 * @returns {{ok:boolean, model:object|null, errors:Array, warnings:Array}}
 */
export function compileModel(cfg) {
  const v = validatePlant(cfg);
  if (!v.ok) return { ok: false, model: null, errors: v.errors, warnings: v.warnings };

  const t = cfg.transformer;
  const vBT = t.v2_V; // tensión de referencia del cálculo [V]
  const vMT = t.v1_kV * 1000;
  const ratio = vMT / vBT; // V_MT real = V_referida · ratio
  const sBase_VA = t.sn_kVA * 1000;
  const zBase = (vBT * vBT) / sBase_VA; // [Ω] base BT (T-02)
  const xPct = Math.sqrt(t.uk_pct ** 2 - t.r_pct ** 2);
  const zT = c((t.r_pct / 100) * zBase, (xPct / 100) * zBase);
  const tapFactor = 1 + (t.tap_pct ?? 0) / 100;
  const iNomSec_A = sBase_VA / (SQRT3 * vBT);

  let zTh = C0;
  if (cfg.grid.model === 'thevenin') {
    const zMag = (vBT * vBT) / (cfg.grid.thevenin.scc_MVA * 1e6);
    const r = zMag / Math.sqrt(1 + cfg.grid.thevenin.xr ** 2);
    zTh = c(r, r * cfg.grid.thevenin.xr);
  }

  const nodes = cfg.network.nodes.map((n) => ({
    id: n.id,
    name: n.name ?? n.id,
    side: n.side,
    vNom_V: n.side === 'MT' ? vMT : vBT,
    scale: n.side === 'MT' ? ratio : 1,
  }));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const branches = cfg.network.branches.map((b) => {
    let z = C0;
    if (b.kind === 'alimentador') z = c(b.r_ohm, b.x_ohm);
    else if (b.kind === 'transformador') z = zT;
    else if (b.kind === 'red') z = zTh;
    return {
      id: b.id,
      name: b.name ?? b.id,
      kind: b.kind,
      from: b.from,
      to: b.to,
      breaker: b.breaker ?? null,
      z,
      a: b.kind === 'transformador' ? tapFactor : 1,
      iMax_A: b.kind === 'alimentador' ? b.iMax_A : null,
      side: nodeById.get(b.to).side,
    };
  });
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const branchToNode = new Map(branches.map((b) => [b.to, b]));
  const childBranches = new Map(nodes.map((n) => [n.id, []]));
  for (const b of branches) childBranches.get(b.from).push(b);

  const root = nodes.find((n) => !branchToNode.has(n.id)).id;
  const order = [];
  const queue = [root];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const b of childBranches.get(id)) queue.push(b.to);
  }

  const loads = cfg.loads.map((l) => ({ ...l, bus: branchById.get(l.feeder).to }));
  const loadsByNode = new Map(nodes.map((n) => [n.id, []]));
  for (const l of loads) loadsByNode.get(l.bus).push(l);

  const trBranch = branchById.get(t.branch);
  const model = {
    plantId: cfg.plantId,
    name: cfg.name,
    configVersion: cfg.configVersion,
    schemaVersion: cfg.schemaVersion,
    f_Hz: cfg.grid.f_Hz,
    gridModel: cfg.grid.model,
    vBT_V: vBT,
    vMT_V: vMT,
    ratio,
    root,
    order,
    nodes,
    branches,
    transformer: {
      id: t.id,
      branch: t.branch,
      from: trBranch.from,
      to: trBranch.to,
      sn_kVA: t.sn_kVA,
      zBase_ohm: zBase,
      r_ohm: zT.re,
      x_ohm: zT.im,
      x_pct: xPct,
      tapFactor,
      iNomSec_A,
      pNoLoad_kW: t.pNoLoad_kW,
      qMagnetizing_kvar: t.qMagnetizing_kvar ?? 0,
    },
    bank: { ...cfg.capacitorBank },
    meters: cfg.meters.map((m) => ({ ...m, voltageRef: m.voltageRef ?? 'branch' })),
    loads,
    processes: cfg.processes,
    production: { ...cfg.production },
    shifts: (cfg.shifts ?? []).map((s) => ({ ...s })),
    startMethods: cfg.startMethods,
    limits: cfg.limits,
    solver: cfg.solver,
    environment: cfg.environment ? JSON.parse(JSON.stringify(cfg.environment)) : null,
    profile: cfg.profile ? JSON.parse(JSON.stringify(cfg.profile)) : null,
    initialState: cfg.initialState ?? { loadState: 'apagado', x: 1, u: 1, bankSteps: 0 },
  };
  // Índices (Map/Set) no enumerables, definidos antes del congelado.
  Object.defineProperties(model, {
    nodeById: { value: nodeById },
    branchById: { value: branchById },
    branchToNode: { value: branchToNode },
    childBranches: { value: childBranches },
    loadsByNode: { value: loadsByNode },
    loadIndex: { value: new Map(loads.map((l) => [l.id, l])) },
    breakerIds: { value: new Set(cfg.breakers.map((b) => b.id)) },
    breakerNormal: { value: new Map(cfg.breakers.map((b) => [b.id, b.normal])) },
  });
  deepFreeze(model);
  return { ok: true, model, errors: [], warnings: v.warnings };
}

/** Estado inicial según la configuración: interruptores en su posición normal, cargas según initialState. */
export function defaultState(model) {
  const is = model.initialState;
  const breakers = {};
  for (const [id, n] of model.breakerNormal) breakers[id] = n;
  const loads = {};
  for (const l of model.loads)
    loads[l.id] = l.kind === 'motor' ? { state: is.loadState, x: is.x } : { state: is.loadState, u: is.u };
  return { grid: { present: true, vPu: 1 }, breakers, loads, bank: { steps: is.bankSteps ?? 0 } };
}

/** Todos los interruptores cerrados y todos los equipos en marcha a plena carga (x = u = 1). */
export function fullLoadState(model, bankSteps = 0) {
  const s = defaultState(model);
  for (const id of Object.keys(s.breakers)) s.breakers[id] = 'cerrado';
  for (const l of model.loads) s.loads[l.id] = l.kind === 'motor' ? { state: 'marcha', x: 1 } : { state: 'marcha', u: 1 };
  s.bank.steps = bankSteps;
  return s;
}

/** Copia profunda de un estado de mando (los estados son datos JSON simples). */
export const cloneState = (s) => JSON.parse(JSON.stringify(s));
