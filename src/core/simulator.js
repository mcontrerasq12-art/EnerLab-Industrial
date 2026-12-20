// EnerLab Industrial — orquestación de un cálculo estático (H1) y construcción del StepResult.
// Módulo puro. La interfaz solo formatea este resultado; nunca recalcula ingeniería.

import { SQRT3, ND, EPS_POWER, cadd, cabs, cmul, cconj, cangleDeg } from './units.js';
import { energize, solveFlow } from './network.js';
import { validateState } from './validation.js';
import { ENGINE_VERSION, CAPABILITIES } from './version.js';

/** P-2: aviso desde warn_pct; sobrecarga estrictamente superior a overloadAbove_pct. Sin disparo en H1. */
export function classifyLoading(pct, limits) {
  if (pct === null || pct === undefined) return null;
  if (pct > limits.overloadAbove_pct) return 'sobrecarga';
  if (pct >= limits.warn_pct) return 'aviso';
  return 'normal';
}

/** P-1 y T-05: clasificación informativa de tensión (no declara colapso). */
export function classifyVoltage(vPu, limits) {
  if (vPu === null || vPu === undefined) return null;
  if (vPu < limits.severeUndervoltage_pu) return 'subtension-severa';
  if (limits.undervoltage_pu !== undefined && vPu < limits.undervoltage_pu) return 'subtension';
  if (limits.overvoltage_pu !== undefined && vPu > limits.overvoltage_pu) return 'sobretension';
  return 'normal';
}

const pfOf = (p, q, s) => {
  if (!(s > EPS_POWER)) return { pf: null, pfType: null, nd: ND.INDETERMINADO };
  const pfType = q > EPS_POWER ? 'ind' : q < -EPS_POWER ? 'cap' : 'unitario';
  return { pf: p / s, pfType, nd: null };
};

/** Medición de magnitudes eléctricas en un punto, con la semántica P-3. */
function measurement({ energized, ok, vLL, iA, p, q, f }) {
  const base = { energized, thd: null, unbalance: null };
  const nd = { thd: ND.NO_MODELADO, unbalance: ND.NO_MODELADO };
  if (!energized) {
    return { ...base, vLL_V: 0, vLN_V: 0, i_A: 0, p_kW: 0, q_kvar: 0, s_kVA: 0, pf: null, pfType: null, f_Hz: null,
      nd: { ...nd, pf: ND.SIN_TENSION, f_Hz: ND.SIN_TENSION } };
  }
  if (!ok) {
    const n = ND.NO_CONVERGENTE;
    return { ...base, vLL_V: null, vLN_V: null, i_A: null, p_kW: null, q_kvar: null, s_kVA: null, pf: null, pfType: null, f_Hz: f,
      nd: { ...nd, vLL_V: n, vLN_V: n, i_A: n, p_kW: n, q_kvar: n, s_kVA: n, pf: n } };
  }
  const s = Math.hypot(p, q);
  const pf = pfOf(p, q, s);
  const out = { ...base, vLL_V: vLL, vLN_V: vLL / SQRT3, i_A: iA, p_kW: p, q_kvar: q, s_kVA: s, pf: pf.pf, pfType: pf.pfType, f_Hz: f, nd };
  if (pf.nd) out.nd = { ...nd, pf: pf.nd };
  return out;
}

/**
 * Resuelve el estado estático de la planta para un estado de mando.
 * @param model modelo compilado (compileModel)
 * @param state { grid:{present,vPu}, breakers:{id:'cerrado'|'abierto'}, loads:{id:{state,x|u}}, bank:{steps} }
 * @param opts  { tol_pu, maxIter, t_s }
 */
export function solveStatic(model, state, opts = {}) {
  const head = { engineVersion: ENGINE_VERSION, plantId: model.plantId, configVersion: model.configVersion, t_s: opts.t_s ?? 0 };
  if (!opts.skipValidation) {
    const vs = validateState(model, state);
    if (!vs.ok) {
      return { ...head, status: 'estado-invalido', converged: false, integrable: false, pauseRequested: true, errors: vs.errors };
    }
  }
  const en = energize(model, state);
  const flow = solveFlow(model, state, en, opts);
  const ok = flow.converged;
  const f = model.f_Hz; // frecuencia común de la red pública en todo nodo energizado

  // Barras
  const buses = {};
  const conditions = [];
  for (const n of model.nodes) {
    const on = en.nodeOn.get(n.id);
    if (!on) {
      buses[n.id] = { energized: false, vLL_V: 0, vLN_V: 0, v_pu: 0, angle_deg: null, f_Hz: null, condition: 'sin-tension',
        nd: { angle_deg: ND.SIN_TENSION, f_Hz: ND.SIN_TENSION } };
      continue;
    }
    if (!ok) {
      buses[n.id] = { energized: true, vLL_V: null, vLN_V: null, v_pu: null, angle_deg: null, f_Hz: f, condition: null,
        nd: { vLL_V: ND.NO_CONVERGENTE, vLN_V: ND.NO_CONVERGENTE, v_pu: ND.NO_CONVERGENTE, angle_deg: ND.NO_CONVERGENTE, condition: ND.NO_CONVERGENTE } };
      continue;
    }
    const v = flow.V.get(n.id);
    const vLL = cabs(v) * SQRT3 * n.scale;
    const vPu = vLL / n.vNom_V;
    const cond = classifyVoltage(vPu, model.limits);
    buses[n.id] = { energized: true, vLL_V: vLL, vLN_V: vLL / SQRT3, v_pu: vPu, angle_deg: cangleDeg(v), f_Hz: f, condition: cond };
    if (cond !== 'normal') conditions.push({ target: n.id, type: cond, value: vPu, unit: 'pu' });
  }

  // Ramas
  const branches = {};
  let lossP = 0;
  let lossQ = 0;
  let gridLossP = 0;
  let gridLossQ = 0;
  for (const br of model.branches) {
    const on = en.branchOn.get(br.id);
    const iTo = flow.iTo.get(br.id);
    const scale = model.nodeById.get(br.to).scale;
    const r = { kind: br.kind, energized: on };
    if (!ok && on) {
      const n = ND.NO_CONVERGENTE;
      Object.assign(r, { i_A: null, pLoss_kW: null, qLoss_kvar: null, nd: { i_A: n, pLoss_kW: n, qLoss_kvar: n } });
      if (br.kind === 'alimentador' || br.kind === 'transformador') {
        r.loading_pct = null;
        r.loadingClass = null;
        r.nd.loading_pct = n;
        r.nd.loadingClass = n;
      }
      branches[br.id] = r;
      continue;
    }
    const iMag = on ? cabs(iTo) : 0;
    const pl = (3 * iMag * iMag * br.z.re) / 1000;
    const ql = (3 * iMag * iMag * br.z.im) / 1000;
    if (br.kind === 'red') { gridLossP += pl; gridLossQ += ql; } else { lossP += pl; lossQ += ql; }
    r.i_A = iMag / scale;
    r.pLoss_kW = pl;
    r.qLoss_kvar = ql;
    if (br.kind === 'alimentador') {
      r.iMax_A = br.iMax_A;
      r.loading_pct = (100 * r.i_A) / br.iMax_A;
      r.loadingClass = classifyLoading(r.loading_pct, model.limits);
      if (r.loadingClass !== 'normal') conditions.push({ target: br.id, type: r.loadingClass, value: r.loading_pct, unit: '%' });
    }
    if (br.kind === 'transformador') {
      const tr = model.transformer;
      const vS = flow.V.get(br.to);
      const sSec = (3 * cabs(cmul(vS, cconj(iTo)))) / 1000;
      const iPrim = cabs(cadd(flow.iFrom.get(br.id), flow.iNode.get(br.from))) / model.ratio;
      Object.assign(r, {
        iSec_A: iMag,
        iPrim_A: on ? iPrim : 0,
        iNomSec_A: tr.iNomSec_A,
        loading_pct: (100 * iMag) / tr.iNomSec_A, // D-03: definición oficial por corriente
        sSec_kVA: on ? sSec : 0,
        sRatio_pct: on ? (100 * sSec) / tr.sn_kVA : 0, // referencia S/Sn
        pCu_kW: pl,
        qX_kvar: ql,
        pNoLoad_kW: flow.t1Shunt.p_kW,
        qMagnetizing_kvar: flow.t1Shunt.q_kvar,
      });
      r.pLoss_kW = pl + flow.t1Shunt.p_kW;
      r.qLoss_kvar = ql + flow.t1Shunt.q_kvar;
      r.loadingClass = classifyLoading(r.loading_pct, model.limits);
      if (r.loadingClass !== 'normal') conditions.push({ target: br.id, type: r.loadingClass, value: r.loading_pct, unit: '%' });
      lossP += flow.t1Shunt.p_kW;
      lossQ += flow.t1Shunt.q_kvar;
    }
    branches[br.id] = r;
  }

  // Analizadores y punto de suministro equivalente
  const meters = {};
  for (const m of model.meters) {
    const br = model.branchById.get(m.branch);
    const nodeId = m.end === 'from' ? br.from : br.to;
    const node = model.nodeById.get(nodeId);
    const energized = m.voltageRef === 'bus' ? en.nodeOn.get(nodeId) : en.branchOn.get(br.id);
    let vLL = 0, iA = 0, p = 0, q = 0;
    if (energized && ok) {
      const v = flow.V.get(nodeId);
      const i = m.end === 'from' ? flow.iFrom.get(br.id) : flow.iTo.get(br.id);
      const s = cmul(v, cconj(i));
      vLL = cabs(v) * SQRT3 * node.scale;
      iA = cabs(i) / node.scale;
      p = (3 * s.re) / 1000;
      q = (3 * s.im) / 1000;
    }
    const breakerSide = br.breaker ? (m.voltageRef === 'bus' ? 'aguas-arriba' : 'aguas-abajo') : null;
    meters[m.id] = {
      visible: m.visible !== false,
      breaker: br.breaker,
      breakerSide,
      ...measurement({ energized, ok, vLL, iA, p, q, f: energized ? f : null }),
    };
  }

  // Cargas
  const loads = {};
  let sumP = 0;
  let sumQ = 0;
  for (const l of model.loads) {
    const ls = state.loads[l.id];
    const on = en.nodeOn.get(l.bus);
    const d = flow.loadPQ.get(l.id) ?? { p_kW: 0, q_kvar: 0, pmec_kW: 0 };
    const r = { feeder: l.feeder, process: l.process, kind: l.kind, state: ls.state, energized: on };
    if (l.kind === 'motor') r.x = ls.x; else r.u = ls.u;
    if (on && !ok) {
      const n = ND.NO_CONVERGENTE;
      Object.assign(r, {
        p_kW: null, q_kvar: null, s_kVA: null, i_A: null, pf: null, pmec_kW: null, eta: null,
        nd: { p_kW: n, q_kvar: n, s_kVA: n, i_A: n, pf: n, pmec_kW: l.kind === 'motor' ? n : ND.NO_APLICA, eta: l.kind === 'motor' ? n : ND.NO_APLICA },
      });
      loads[l.id] = r;
      continue;
    }
    const p = on ? d.p_kW : 0;
    const q = on ? d.q_kvar : 0;
    const s = Math.hypot(p, q);
    const vLL = on ? buses[l.bus].vLL_V : 0;
    sumP += p;
    sumQ += q;
    Object.assign(r, { p_kW: p, q_kvar: q, s_kVA: s, i_A: on && vLL > 0 ? (s * 1000) / (SQRT3 * vLL) : 0, nd: {} });
    const pf = pfOf(p, q, s);
    r.pf = on ? pf.pf : null;
    if (!on) r.nd.pf = ND.SIN_TENSION; else if (pf.nd) r.nd.pf = pf.nd;
    if (l.kind !== 'motor') { r.pmec_kW = null; r.eta = null; r.nd.eta = ND.NO_APLICA; }
    else if (!on) { r.pmec_kW = 0; r.eta = null; r.nd.eta = ND.SIN_TENSION; }
    else if (ls.state === 'arranque') { r.pmec_kW = null; r.eta = null; r.nd.eta = ND.NO_MODELADO; r.nd.pmec_kW = ND.NO_MODELADO; }
    else if (!(p > EPS_POWER)) { r.pmec_kW = 0; r.eta = null; r.nd.eta = ND.INDETERMINADO; }
    else { r.pmec_kW = d.pmec_kW; r.eta = d.pmec_kW / p; }
    loads[l.id] = r;
  }

  // Banco (H1: manual)
  const bankV = en.bankOn && ok ? buses[model.bank.bus].vLL_V : en.bankOn ? null : 0;
  const bank = {
    id: model.bank.id,
    mode: 'manual',
    energized: en.bankOn,
    stepsOrdered: state.bank.steps,
    stepsOn: en.bankOn ? state.bank.steps : 0,
    vLL_V: bankV,
    q_kvar: en.bankOn ? (ok ? flow.bankQ : null) : 0,
    qNominalOn_kvar: (en.bankOn ? state.bank.steps : 0) * model.bank.stepKvar,
  };
  if (en.bankOn && !ok) bank.nd = { q_kvar: ND.NO_CONVERGENTE, vLL_V: ND.NO_CONVERGENTE };

  // Procesos (H1: solo estado de energización; la producción se calcula en H2)
  const processes = {};
  for (const pr of model.processes) {
    const ls = model.loads.filter((l) => l.process === pr.id);
    processes[pr.id] = {
      critical: pr.critical,
      loads: ls.length,
      energized: ls.filter((l) => en.nodeOn.get(l.bus)).length,
      running: ls.filter((l) => en.nodeOn.get(l.bus) && state.loads[l.id].state !== 'apagado').length,
    };
  }

  // Suministro (flujo que entra a la barra MT de la instalación) y balance
  const rootBr = model.childBranches.get(model.root)[0];
  let supply = { p_kW: 0, q_kvar: 0 };
  let balance = { p_err_kW: 0, q_err_kvar: 0 };
  if (!ok) {
    supply = { p_kW: null, q_kvar: null, nd: ND.NO_CONVERGENTE };
    balance = { p_err_kW: null, q_err_kvar: null, nd: ND.NO_CONVERGENTE };
  } else if (en.branchOn.get(rootBr.id)) {
    const s = cmul(flow.V.get(rootBr.to), cconj(flow.iTo.get(rootBr.id)));
    supply = { p_kW: (3 * s.re) / 1000, q_kvar: (3 * s.im) / 1000 };
    const qc = en.bankOn ? flow.bankQ : 0;
    balance = { p_err_kW: supply.p_kW - sumP - lossP, q_err_kvar: supply.q_kvar - sumQ - lossQ + qc };
  }

  const status = ok ? 'completo' : 'incompleto';
  return {
    ...head,
    status,
    converged: ok,
    integrable: ok, // P-4: nunca integrar energía con un resultado no convergente
    pauseRequested: !ok,
    failureReason: flow.reason,
    iterations: flow.iterations,
    mismatch_pu: flow.mismatch_pu,
    f_Hz: en.gridOn ? f : null,
    buses,
    branches,
    meters,
    bank,
    loads,
    processes,
    production: { requested: null, actual: null, nd: ND.NO_MODELADO }, // H2
    totals: ok
      ? { loadP_kW: sumP, loadQ_kvar: sumQ, lossP_kW: lossP, lossQ_kvar: lossQ, bankQ_kvar: en.bankOn ? flow.bankQ : 0, gridLossP_kW: gridLossP, gridLossQ_kvar: gridLossQ }
      : null,
    supply,
    balance,
    conditions,
    capabilities: CAPABILITIES,
  };
}
