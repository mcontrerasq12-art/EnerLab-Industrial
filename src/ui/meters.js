// EnerLab Industrial — vista de los siete analizadores virtuales PM-00…PM-06 (+ SUM-MT) con nombres de proceso (A.3, A.5, A.6).

import { formatNumber, formatPF, formatND } from '../format/number.js';
import { BREAKER_SIDE_LABELS, getMeterLabel, getMeterShortName } from '../format/labels.js';
import { renderLineChartSVG } from './charts.js';
import { esc } from './ui-helpers.js';

export function renderMetersView({ snapshot, summary, history, modelMeta, selectedMeter = 'PM-00' }) {
  if (!snapshot || !summary) return `<div class="card">Cargando analizadores virtuales…</div>`;

  const meterCfg = modelMeta.meters.find((m) => m.id === selectedMeter) ?? modelMeta.meters[0];
  const m = snapshot.meters[meterCfg.id];
  const en = summary.energy.meters[meterCfg.id];
  const isMT = meterCfg.id === 'SUM-MT';
  const fullLabel = getMeterLabel(meterCfg.id, modelMeta);

  const tabs = modelMeta.meters
    .map((item) => {
      const active = item.id === meterCfg.id ? 'active' : '';
      const short = getMeterShortName(item.id, modelMeta);
      return `<button type="button" class="tab-btn ${active}" data-action="select-meter" data-meter="${esc(item.id)}">${esc(item.id)} · ${esc(short)}</button>`;
    })
    .join('');

  const pTrend = renderLineChartSVG({
    points: history,
    series: [
      { label: `P ${meterCfg.id}`, color: 'var(--accent)', getValue: (pt) => pt.meters?.[meterCfg.id]?.p, unit: 'kW', decimals: 2 },
      { label: `Q ${meterCfg.id}`, color: 'var(--warn)', getValue: (pt) => pt.meters?.[meterCfg.id]?.q, unit: 'kvar', decimals: 2 },
    ],
  });

  const iTrend = renderLineChartSVG({
    points: history,
    series: [
      { label: `Corriente ${meterCfg.id}`, color: 'var(--ok)', getValue: (pt) => pt.meters?.[meterCfg.id]?.i, unit: 'A', decimals: 1 },
    ],
  });

  return `
    <div class="view-header">
      <div>
        <h1>Analizadores de redes virtuales</h1>
        <p>Siete analizadores en baja tensión (PM-00 a PM-06) y punto de suministro equivalente MT calculado. Sistema equilibrado.</p>
      </div>
    </div>

    <div class="meter-tabs" role="tablist" aria-label="Selector de analizador">${tabs}</div>

    ${isMT ? `<div class="notice notice-info mb-2"><strong>${esc(getMeterLabel('SUM-MT', modelMeta))}</strong> se calcula internamente aguas arriba de T1 y Q-MT; no corresponde a un octavo analizador físico (D-01).</div>` : ''}

    <div class="card mb-2">
      <div class="flex-between">
        <div>
          <h2 style="margin:0; font-size:17px">${esc(fullLabel)}</h2>
          <p class="text-xs muted" style="margin:3px 0 0">
            Rama: <strong>${esc(meterCfg.branch)}</strong> ·
            ${m.breaker ? `${esc(BREAKER_SIDE_LABELS[m.breakerSide] ?? m.breakerSide)} (<strong>${esc(m.breaker)}</strong>)` : 'Sin interruptor asociado'}
          </p>
        </div>
        <span class="badge ${m.energized ? 'badge-ok' : 'badge-off'}">${m.energized ? 'Energizado' : 'Sin tensión'}</span>
      </div>
    </div>

    <div class="grid grid-3">
      <section class="card">
        <h3 class="card-title"><span>Tensiones y corrientes</span><span class="text-xs muted">Equilibrado</span></h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Magnitud</th><th class="num">L1</th><th class="num">L2</th><th class="num">L3</th></tr></thead>
            <tbody>
              <tr>
                <td>Tensión línea-línea</td>
                <td class="num">${formatNumber(m.vLL_V, 1, { unit: 'V', ndCode: m.nd?.vLL_V })}</td>
                <td class="num">${formatNumber(m.vLL_V, 1, { unit: 'V', ndCode: m.nd?.vLL_V })}</td>
                <td class="num">${formatNumber(m.vLL_V, 1, { unit: 'V', ndCode: m.nd?.vLL_V })}</td>
              </tr>
              <tr>
                <td>Tensión línea-neutro</td>
                <td class="num">${formatNumber(m.vLN_V, 1, { unit: 'V', ndCode: m.nd?.vLN_V })}</td>
                <td class="num">${formatNumber(m.vLN_V, 1, { unit: 'V', ndCode: m.nd?.vLN_V })}</td>
                <td class="num">${formatNumber(m.vLN_V, 1, { unit: 'V', ndCode: m.nd?.vLN_V })}</td>
              </tr>
              <tr>
                <td>Corriente de fase</td>
                <td class="num">${formatNumber(m.i_A, 1, { unit: 'A', ndCode: m.nd?.i_A })}</td>
                <td class="num">${formatNumber(m.i_A, 1, { unit: 'A', ndCode: m.nd?.i_A })}</td>
                <td class="num">${formatNumber(m.i_A, 1, { unit: 'A', ndCode: m.nd?.i_A })}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="text-xs muted mt-2">
          Frecuencia eléctrica: <strong class="num">${formatNumber(m.f_Hz, 1, { unit: 'Hz', ndCode: m.nd?.f_Hz })}</strong>
        </div>
      </section>

      <section class="card">
        <h3 class="card-title"><span>Potencias y acumulados</span></h3>
        <div class="table-wrap">
          <table class="data-table">
            <tbody>
              <tr><td>Potencia activa (P)</td><td class="num fw-600">${formatNumber(m.p_kW, 2, { unit: 'kW', ndCode: m.nd?.p_kW })}</td></tr>
              <tr><td>Potencia reactiva (Q)</td><td class="num fw-600">${formatNumber(m.q_kvar, 2, { unit: 'kvar', ndCode: m.nd?.q_kvar })}</td></tr>
              <tr><td>Potencia aparente (S)</td><td class="num fw-600">${formatNumber(m.s_kVA, 2, { unit: 'kVA', ndCode: m.nd?.s_kVA })}</td></tr>
              <tr><td>Factor de potencia (FP)</td><td class="num fw-600">${formatPF(m.pf, m.pfType, m.nd?.pf, 2)}</td></tr>
              <tr><td>Energía activa acumulada</td><td class="num">${formatNumber(en.eP_kWh, 2, { unit: 'kWh' })}</td></tr>
              <tr><td>Reactiva ind. / cap.</td><td class="num">${formatNumber(en.eQind_kvarh, 2)} / ${formatNumber(en.eQcap_kvarh, 2)} kvarh</td></tr>
              <tr><td>Demanda máx. 15 min</td><td class="num">${formatNumber(en.maxDemand_kW, 2, { unit: 'kW', ndCode: en.nd?.maxDemand_kW })}</td></tr>
              <tr><td>Ventana parcial (${en.currentWindow.elapsed_s} s)</td><td class="num">${formatNumber(en.currentWindow.meanSoFar_kW, 2, { unit: 'kW' })}</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <h3 class="card-title"><span>Calidad avanzada</span><span class="badge badge-off">Mejora futura</span></h3>
        <div class="table-wrap">
          <table class="data-table">
            <tbody>
              <tr><td>THD de tensión eléctrica</td><td class="num">${formatND(m.nd?.thd ?? 'no-modelado')}</td></tr>
              <tr><td>THD de corriente</td><td class="num">${formatND(m.nd?.thd ?? 'no-modelado')}</td></tr>
              <tr><td>Desequilibrio de tensión</td><td class="num">${formatND(m.nd?.unbalance ?? 'no-modelado')}</td></tr>
              <tr><td>Desequilibrio de corriente</td><td class="num">${formatND(m.nd?.unbalance ?? 'no-modelado')}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="notice mt-2 text-xs">
          <span>Modelamiento trifásico desequilibrado y THD están registrados como mejoras futuras (V1.x) y se informan explícitamente como <strong>N/D (no modelado)</strong>.</span>
        </div>
      </section>
    </div>

    <div class="grid grid-2 mt-2">
      <section class="card">
        <h3 class="card-title"><span>Tendencia P / Q — ${esc(fullLabel)}</span></h3>
        ${pTrend}
      </section>
      <section class="card">
        <h3 class="card-title"><span>Tendencia de corriente — ${esc(fullLabel)}</span></h3>
        ${iTrend}
      </section>
    </div>
  `;
}
