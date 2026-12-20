// EnerLab Industrial — caso ideal a tensión constante sin pérdidas (E01/E02).
// Separado del flujo con red (EST, prompt 1). Módulo puro.
// Respeta la energización por interruptores; no incluye impedancias ni pérdidas de T1.

import { SQRT3, ND, EPS_POWER } from './units.js';
import { energize } from './network.js';
import { loadDemand } from './loads.js';
import { bankQ_kvar } from './compensation.js';

/**
 * @param opts { vLL_V } tensión línea-línea constante en todas las barras BT (por defecto la nominal de T1)
 * @returns P, Q, S, FP, I y cargabilidad de T1 (I/I_n,sec) en el tablero, más el detalle por alimentador.
 */
export function idealCase(model, state, opts = {}) {
  const vLL = opts.vLL_V ?? model.vBT_V;
  const en = energize(model, state);
  const feeders = {};
  let p = 0;
  let q = 0;
  for (const l of model.loads) {
    const on = en.nodeOn.get(l.bus);
    const d = on ? loadDemand(l, state.loads[l.id], vLL, model.vBT_V, model.startMethods) : { p_kW: 0, q_kvar: 0 };
    const f = (feeders[l.feeder] ??= { p_kW: 0, q_kvar: 0 });
    f.p_kW += d.p_kW;
    f.q_kvar += d.q_kvar;
    p += d.p_kW;
    q += d.q_kvar;
  }
  for (const f of Object.values(feeders)) {
    f.s_kVA = Math.hypot(f.p_kW, f.q_kvar);
    f.i_A = (f.s_kVA * 1000) / (SQRT3 * vLL);
  }
  const qc = en.bankOn ? bankQ_kvar(model.bank, state.bank.steps, vLL) : 0;
  const qNet = q - qc;
  const s = Math.hypot(p, qNet);
  const i = (s * 1000) / (SQRT3 * vLL);
  return {
    mode: 'ideal-tension-constante-sin-perdidas',
    vLL_V: vLL,
    loadP_kW: p,
    loadQ_kvar: q,
    bankQ_kvar: qc,
    p_kW: p,
    q_kvar: qNet,
    s_kVA: s,
    pf: s > EPS_POWER ? p / s : null,
    pfType: s > EPS_POWER ? (qNet > EPS_POWER ? 'ind' : qNet < -EPS_POWER ? 'cap' : 'unitario') : null,
    nd: s > EPS_POWER ? {} : { pf: ND.INDETERMINADO },
    i_A: i,
    loading_pct: (100 * i) / model.transformer.iNomSec_A,
    feeders,
  };
}
