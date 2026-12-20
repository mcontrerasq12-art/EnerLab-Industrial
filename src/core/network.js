// EnerLab Industrial — energización por topología y flujo radial fasorial (barrido atrás-adelante).
// Módulo puro. Red trifásica equilibrada resuelta por fase, referida a BT (relación ideal).
// Convenciones: V e I fasores de fase [V], [A]; S de carga en kW/kvar trifásicos; Q > 0 inductivo.

import { SQRT3, c, C0, cadd, csub, cmul, cconj, cabs, cdiv, cscale, cfinite } from './units.js';
import { loadDemand } from './loads.js';
import { bankQ_kvar } from './compensation.js';

const closed = (state, breakerId) => !breakerId || state.breakers[breakerId] === 'cerrado';

/**
 * Energización: un nodo tiene tensión si la red está presente y todos los interruptores
 * entre la raíz y el nodo están cerrados. No depende del flujo (no requiere convergencia).
 */
export function energize(model, state) {
  const gridOn = state.grid.present === true && state.grid.vPu > 0;
  const nodeOn = new Map([[model.root, gridOn]]);
  const branchOn = new Map();
  for (const id of model.order) {
    if (id === model.root) continue;
    const br = model.branchToNode.get(id);
    const on = nodeOn.get(br.from) && closed(state, br.breaker);
    nodeOn.set(id, on);
    branchOn.set(br.id, on);
  }
  const bankOn = nodeOn.get(model.bank.bus) && closed(state, model.bank.breaker);
  const transformerOn = nodeOn.get(model.transformer.from);
  return { gridOn, nodeOn, branchOn, bankOn, transformerOn };
}

/** Corriente de fase absorbida por una potencia trifásica S = P + jQ [kW, kvar] a la tensión de fase V. */
const currentFromS = (p_kW, q_kvar, v) => cconj(cdiv(c((p_kW * 1000) / 3, (q_kvar * 1000) / 3), v));

/**
 * Inyecciones nodales (demandas) a las tensiones V. Devuelve corriente por nodo y el detalle
 * de potencia de cada elemento evaluado a esa tensión.
 */
function injections(model, state, en, V) {
  const iNode = new Map();
  const loadPQ = new Map();
  let bankQ = 0;
  let t1Shunt = { p_kW: 0, q_kvar: 0 };
  for (const id of model.order) {
    let i = C0;
    if (en.nodeOn.get(id)) {
      const v = V.get(id);
      const vLL = cabs(v) * SQRT3; // referida a BT
      for (const load of model.loadsByNode.get(id)) {
        const d = loadDemand(load, state.loads[load.id], vLL, model.vBT_V, model.startMethods);
        loadPQ.set(load.id, d);
        if (d.p_kW !== 0 || d.q_kvar !== 0) i = cadd(i, currentFromS(d.p_kW, d.q_kvar, v));
      }
      if (id === model.bank.bus && en.bankOn) {
        bankQ = bankQ_kvar(model.bank, state.bank.steps, vLL); // Q ∝ V² (recalculado en cada iteración)
        if (bankQ !== 0) i = cadd(i, currentFromS(0, -bankQ, v));
      }
      if (id === model.transformer.from && en.transformerOn) {
        // T-01: pérdida en vacío (y magnetización opcional) como admitancia en bornes primarios.
        const k = (vLL / model.vBT_V) ** 2;
        t1Shunt = { p_kW: model.transformer.pNoLoad_kW * k, q_kvar: model.transformer.qMagnetizing_kvar * k };
        if (t1Shunt.p_kW !== 0 || t1Shunt.q_kvar !== 0) i = cadd(i, currentFromS(t1Shunt.p_kW, t1Shunt.q_kvar, v));
      }
    } else {
      for (const load of model.loadsByNode.get(id)) loadPQ.set(load.id, { p_kW: 0, q_kvar: 0, pmec_kW: 0 });
    }
    iNode.set(id, i);
  }
  return { iNode, loadPQ, bankQ, t1Shunt };
}

/** Barrido atrás: corriente de cada rama en su extremo receptor (lado `to`). */
function backward(model, en, iNode) {
  const iTo = new Map();
  const iFrom = new Map();
  for (let k = model.order.length - 1; k >= 0; k--) {
    const id = model.order[k];
    if (id === model.root) continue;
    const br = model.branchToNode.get(id);
    let i = C0;
    if (en.branchOn.get(br.id)) {
      i = iNode.get(id);
      for (const ch of model.childBranches.get(id)) i = cadd(i, iFrom.get(ch.id));
    }
    iTo.set(br.id, i);
    iFrom.set(br.id, cscale(i, br.a)); // transformador ideal: I_p = a·I_s (referida a BT)
  }
  return { iTo, iFrom };
}

/** Barrido adelante: V_to = a·V_from − Z·I_to. */
function forward(model, en, vSrc, iTo) {
  const V = new Map([[model.root, en.gridOn ? vSrc : C0]]);
  for (const id of model.order) {
    if (id === model.root) continue;
    const br = model.branchToNode.get(id);
    V.set(id, en.nodeOn.get(id) ? csub(cscale(V.get(br.from), br.a), cmul(br.z, iTo.get(br.id))) : C0);
  }
  return V;
}

/**
 * Flujo de potencia radial. Arranca en tensión nominal (con la relación de T1 aplicada).
 * @param {object} opts { tol_pu, maxIter } (por defecto los de la configuración, D-06)
 * @returns objeto interno con tensiones, corrientes, demandas y diagnóstico de convergencia.
 */
export function solveFlow(model, state, en, opts = {}) {
  const tol = opts.tol_pu ?? model.solver.tol_pu;
  const maxIter = opts.maxIter ?? model.solver.maxIter;
  const vBasePh = model.vBT_V / SQRT3;
  const vSrc = c(state.grid.vPu * vBasePh, 0);

  // Inicio: tensión nominal en todo nodo energizado (aguas abajo de T1 multiplicada por la derivación).
  let V = new Map();
  for (const id of model.order) {
    if (!en.nodeOn.get(id)) V.set(id, C0);
    else V.set(id, cscale(vSrc, model.nodeById.get(id).side === 'BT' ? model.transformer.tapFactor : 1));
  }

  if (!en.gridOn) {
    const inj = injections(model, state, en, V);
    const { iTo, iFrom } = backward(model, en, inj.iNode);
    return { converged: true, iterations: 0, mismatch_pu: 0, V, iTo, iFrom, ...inj, reason: null };
  }

  let converged = false;
  let iterations = 0;
  let mismatch = Infinity;
  let reason = null;
  for (iterations = 1; iterations <= maxIter; iterations++) {
    const inj = injections(model, state, en, V);
    const { iTo } = backward(model, en, inj.iNode);
    const Vn = forward(model, en, vSrc, iTo);
    mismatch = 0;
    let bad = false;
    for (const id of model.order) {
      const vn = Vn.get(id);
      if (!cfinite(vn)) { bad = true; break; }
      if (en.nodeOn.get(id) && cabs(vn) < 1e-3 * vBasePh) { bad = true; break; } // colapso numérico
      mismatch = Math.max(mismatch, cabs(csub(vn, V.get(id))) / vBasePh);
    }
    if (bad) { reason = 'divergencia-numerica'; mismatch = null; break; }
    V = Vn;
    if (mismatch < tol) { converged = true; break; }
  }
  if (!converged && reason === null) reason = 'maximo-de-iteraciones';
  if (iterations > maxIter) iterations = maxIter;

  // Corrientes y demandas finales coherentes con las tensiones finales.
  const inj = injections(model, state, en, V);
  const { iTo, iFrom } = backward(model, en, inj.iNode);
  let finite = true;
  for (const v of V.values()) if (!cfinite(v)) finite = false;
  for (const i of iTo.values()) if (!cfinite(i)) finite = false;
  if (!finite) { converged = false; reason = reason ?? 'divergencia-numerica'; }
  return { converged, iterations, mismatch_pu: converged ? mismatch : null, V, iTo, iFrom, ...inj, reason };
}
