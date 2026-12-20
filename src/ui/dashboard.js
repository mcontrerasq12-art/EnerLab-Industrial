// EnerLab Industrial — vista Dashboard minimalista de variables eléctricas y productivas (A.2, A.3, A.5, A.6).
// Decimales de visualización: FP 2 dec; V y I 1 dec; P, Q, S y E 2 dec. Solo formatea salidas del motor.

import { formatNumber, formatPercent, formatPF } from '../format/number.js';
import { formatDuration } from '../format/datetime.js';
import { CONDITION_LABELS, DAY_TYPE_LABELS, SHIFT_LABELS, getMeterLabel } from '../format/labels.js';
import { renderLineChartSVG } from './charts.js';
import { barFillClass, clampBarWidth, esc, loadingBadgeClass, voltageBadgeClass } from './ui-helpers.js';

export function renderDashboardView({ snapshot, summary, history, modelMeta, scenario }) {
  if (!snapshot || !summary) {
    return `<div class="card"><p>Iniciando motor de simulación de la planta industrial…</p></div>`;
  }

  const pm00 = snapshot.meters['PM-00'];
  const sumMt = snapshot.meters['SUM-MT'];
  const tg = snapshot.buses.TG;
  const t1 = snapshot.branches.T1;
  const bank = snapshot.bank;
  const prod = snapshot.production;
  const env = snapshot.environment;
  const enPM00 = summary.energy.meters['PM-00'];
  const enMT = summary.energy.meters['SUM-MT'];
  const unit = prod?.unit ?? modelMeta?.production?.unit ?? 'L';
  const vNom = modelMeta?.vBT_V ?? 380;
  const plantName = modelMeta?.name ?? 'Planta piloto láctea';
  const pm00Label = getMeterLabel('PM-00', modelMeta);
  const stopLabel = env?.stopLabel ?? 'Limpieza CIP';

  const nonConvBanner = !snapshot.converged
    ? `<div class="notice notice-danger mb-2" role="alert">
        <strong>Flujo no convergente (${esc(snapshot.failureReason ?? 'error numérico')}):</strong>
        simulación pausada automáticamente (P-4). No se integra energía.
      </div>`
    : '';

  const targetPf = bank.targetPf ?? 0.96;
  const manualMode = bank.mode === 'manual';
  const stepBtns = Array.from({ length: modelMeta.bank.steps + 1 }, (_, n) => {
    const active = bank.stepsOn === n ? 'active' : n > 0 && n <= bank.stepsOn ? 'on' : '';
    return `<button type="button" class="step-btn ${active}" data-action="bank-steps" data-steps="${n}" ${manualMode ? '' : 'disabled title="Cambie a modo manual"'}>${n}</button>`;
  }).join('');

  const pChart = renderLineChartSVG({
    points: history,
    series: [
      { label: 'P · PM-00 (TG)', color: 'var(--accent)', getValue: (pt) => pt.pPM00, unit: 'kW', decimals: 2 },
      { label: 'Q · PM-00 (TG)', color: 'var(--warn)', getValue: (pt) => pt.qPM00, unit: 'kvar', decimals: 2 },
    ],
  });

  const vChart = renderLineChartSVG({
    points: history,
    yMin: Math.round(vNom * 0.89),
    yMax: Math.round(vNom * 1.06),
    series: [
      { label: 'Tensión barra TG', color: 'var(--ok)', getValue: (pt) => pt.vTG, unit: 'V', decimals: 1 },
    ],
  });

  return `
    <div class="view-header">
      <div>
        <h1>Dashboard — ${esc(plantName)}</h1>
        <p>${esc(DAY_TYPE_LABELS[env?.dayType] ?? '')} · ${esc(SHIFT_LABELS[env?.shift] ?? env?.shift ?? '')} · Temp. <strong class="num">${formatNumber(env?.temp_C, 1, { unit: '°C' })}</strong> · ${env?.cipActive ? `<span class="badge badge-warn">${esc(stopLabel)}</span>` : '<span class="badge badge-ok">En producción</span>'}</p>
      </div>
      <div class="flex-row">
        <button type="button" class="btn btn-sm" data-action="toggle-profile-mode" ${scenario?.challenge ? 'disabled' : ''} title="Alterna entre perfil dinámico realista (transiciones suaves de carga en régimen normal) y perfil de referencia H2">
          Perfil: <strong>${env?.profileMode === 'realista' ? 'Dinámico realista' : 'Referencia H2'}</strong>
        </button>
        <button type="button" class="btn btn-sm" data-nav="one-line">Unifilar</button>
        <button type="button" class="btn btn-sm" data-nav="energy">Energía y costos</button>
        <button type="button" class="btn btn-sm" data-nav="challenges">Retos</button>
      </div>
    </div>

    ${nonConvBanner}

    <!-- KPIs principales -->
    <div class="grid grid-4">
      <div class="kpi-card">
        <div class="kpi-label">
          <span>${esc(pm00Label)}</span>
          <span class="badge ${pm00.energized ? 'badge-ok' : 'badge-off'}">${pm00.energized ? 'Energizado' : 'Sin tensión'}</span>
        </div>
        <div class="kpi-value">${formatNumber(pm00.p_kW, 2, { unit: 'kW', ndCode: pm00.nd?.p_kW })}</div>
        <div class="kpi-sub">SUM-MT: <strong class="num">${formatNumber(sumMt.p_kW, 2, { unit: 'kW', ndCode: sumMt.nd?.p_kW })}</strong> · S: <strong class="num">${formatNumber(pm00.s_kVA, 2, { unit: 'kVA', ndCode: pm00.nd?.s_kVA })}</strong></div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">
          <span>Potencia reactiva (PM-00)</span>
          <span class="text-xs muted">Q &gt; 0 ind.</span>
        </div>
        <div class="kpi-value">${formatNumber(pm00.q_kvar, 2, { unit: 'kvar', ndCode: pm00.nd?.q_kvar })}</div>
        <div class="kpi-sub">SUM-MT Q: <strong class="num">${formatNumber(sumMt.q_kvar, 2, { unit: 'kvar', ndCode: sumMt.nd?.q_kvar })}</strong></div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">
          <span>Tensión eléctrica · Barra TG</span>
          <span class="badge ${voltageBadgeClass(tg.condition)}">${esc(CONDITION_LABELS[tg.condition] ?? 'N/D')}</span>
        </div>
        <div class="kpi-value">${formatNumber(tg.vLL_V, 1, { unit: 'V', ndCode: tg.nd?.vLL_V })}</div>
        <div class="kpi-sub">V_LN: <strong class="num">${formatNumber(tg.vLN_V, 1, { unit: 'V', ndCode: tg.nd?.vLN_V })}</strong> · f: <strong class="num">${formatNumber(tg.f_Hz, 1, { unit: 'Hz', ndCode: tg.nd?.f_Hz })}</strong></div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">
          <span>Corriente PM-00 · T1</span>
          <span class="badge ${loadingBadgeClass(t1.loadingClass)}">${esc(CONDITION_LABELS[t1.loadingClass] ?? 'N/D')}</span>
        </div>
        <div class="kpi-value">${formatNumber(pm00.i_A, 1, { unit: 'A', ndCode: pm00.nd?.i_A })}</div>
        <div class="kpi-sub">Cargabilidad T1 (I/Iₙ): <strong class="num">${formatPercent(t1.loading_pct, 1, t1.nd?.loading_pct)}</strong></div>
      </div>
    </div>

    <!-- Compensación, Energía/Demanda y Producción -->
    <div class="grid grid-3 mt-2">
      <section class="card">
        <h2 class="card-title">
          <span>Compensación reactiva · BC1</span>
          <span class="badge ${bank.mode === 'auto' ? 'badge-info' : 'badge-warn'}">${bank.mode === 'auto' ? 'Automático' : 'Manual'}</span>
        </h2>

        <div class="fp-compare">
          <div>
            <div class="text-xs muted">FP objetivo</div>
            <div class="num fw-600" style="font-size:15px">${formatNumber(targetPf, 2)} ind.</div>
          </div>
          <div>
            <div class="text-xs muted">FP alcanzado PM-00</div>
            <div class="num fw-600" style="font-size:15px">${formatPF(pm00.pf, pm00.pfType, pm00.nd?.pf, 2)}</div>
          </div>
          <div>
            <div class="text-xs muted">FP SUM-MT</div>
            <div class="num fw-600" style="font-size:15px">${formatPF(sumMt.pf, sumMt.pfType, sumMt.nd?.pf, 2)}</div>
          </div>
        </div>

        <div class="mt-2 text-sm flex-between">
          <span>Etapas: <strong class="num">${bank.stepsOn} / ${modelMeta.bank.steps}</strong></span>
          <span>Q efectiva: <strong class="num">${formatNumber(bank.q_kvar, 2, { unit: 'kvar', ndCode: bank.nd?.q_kvar })}</strong></span>
        </div>
        ${bank.lockoutRemaining_s > 0 ? `<div class="text-xs mt-1" style="color:var(--warn)">Bloqueo reconexión: ${formatDuration(bank.lockoutRemaining_s)}</div>` : ''}

        <div class="flex-row mt-2">
          <button type="button" class="btn btn-sm ${bank.mode === 'auto' ? 'btn-primary' : ''}" data-action="bank-mode" data-mode="auto">Automático</button>
          <button type="button" class="btn btn-sm ${bank.mode === 'manual' ? 'btn-primary' : ''}" data-action="bank-mode" data-mode="manual">Manual</button>
        </div>
        <div class="step-grid mt-2" aria-label="Etapas del banco">${stepBtns}</div>
      </section>

      <section class="card">
        <h2 class="card-title">
          <span>Energía y demanda (15 min)</span>
          <span class="text-xs muted">${enPM00.completedWindowCount} vent.</span>
        </h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Magnitud</th><th class="num">PM-00 (TG)</th><th class="num">SUM-MT</th></tr>
            </thead>
            <tbody>
              <tr><td>Energía activa</td><td class="num">${formatNumber(enPM00.eP_kWh, 2, { unit: 'kWh' })}</td><td class="num">${formatNumber(enMT.eP_kWh, 2, { unit: 'kWh' })}</td></tr>
              <tr><td>Reactiva inductiva</td><td class="num">${formatNumber(enPM00.eQind_kvarh, 2, { unit: 'kvarh' })}</td><td class="num">${formatNumber(enMT.eQind_kvarh, 2, { unit: 'kvarh' })}</td></tr>
              <tr><td>Reactiva capacitiva</td><td class="num">${formatNumber(enPM00.eQcap_kvarh, 2, { unit: 'kvarh' })}</td><td class="num">${formatNumber(enMT.eQcap_kvarh, 2, { unit: 'kvarh' })}</td></tr>
              <tr><td>Demanda máx. 15 min</td><td class="num">${formatNumber(enPM00.maxDemand_kW, 2, { unit: 'kW', ndCode: enPM00.nd?.maxDemand_kW })}</td><td class="num">${formatNumber(enMT.maxDemand_kW, 2, { unit: 'kW', ndCode: enMT.nd?.maxDemand_kW })}</td></tr>
              <tr><td>Demanda máx. punta</td><td class="num">${formatNumber(enPM00.maxDemandPunta_kW, 2, { unit: 'kW', ndCode: enPM00.nd?.maxDemandPunta_kW })}</td><td class="num">${formatNumber(enMT.maxDemandPunta_kW, 2, { unit: 'kW', ndCode: enMT.nd?.maxDemandPunta_kW })}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="text-xs muted mt-1">
          Ventana parcial (${enPM00.currentWindow.elapsed_s} s / 900 s): <strong class="num">${formatNumber(enPM00.currentWindow.meanSoFar_kW, 2, { unit: 'kW' })}</strong>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">
          <span>Producción, T1 y alarmas</span>
          <span class="badge ${summary.alarms.activeCount > 0 ? 'badge-danger' : 'badge-ok'}">${summary.alarms.activeCount} alarmas</span>
        </h2>
        <div class="flex-between text-sm">
          <span>Solicitada: <strong class="num">${formatNumber(prod.requested_per_h, 0, { unit: `${unit}/h` })}</strong></span>
          <span>Realizada: <strong class="num">${formatNumber(prod.actual_per_h, 0, { unit: `${unit}/h`, ndCode: prod.nd?.actual_per_h })}</strong></span>
        </div>
        <div class="bar-track mt-1">
          <div class="bar-fill" style="width:${clampBarWidth(((prod.actual_per_h ?? 0) / (prod.capacity_per_h || 1)) * 100)}%"></div>
        </div>
        <div class="flex-between text-xs muted mt-1">
          <span>Acumulado: <strong class="num">${formatNumber(summary.production.actualTotal, 0, { unit })}</strong></span>
          <span>IDE: <strong class="num">${formatNumber(summary.production.ide_PM00_kWh_per_unit, 3, { unit: `kWh/${unit}`, ndCode: summary.production.nd?.ide_PM00_kWh_per_unit })}</strong></span>
        </div>

        <hr style="border:0; border-top:1px solid var(--border); margin:10px 0" />

        <div class="flex-between text-sm">
          <span>Transformador T1</span>
          <span class="num fw-600">${formatPercent(t1.loading_pct, 1, t1.nd?.loading_pct)}</span>
        </div>
        <div class="bar-track mt-1">
          <div class="bar-fill ${barFillClass(t1.loading_pct, modelMeta.limits.warn_pct, modelMeta.limits.overloadAbove_pct)}" style="width:${clampBarWidth(t1.loading_pct)}%"></div>
        </div>
        <div class="text-xs muted mt-1">
          Pérdidas T1: <strong class="num">${formatNumber(t1.pLoss_kW, 2, { unit: 'kW', ndCode: t1.nd?.pLoss_kW })}</strong> · Q: <strong class="num">${formatNumber(t1.qLoss_kvar, 2, { unit: 'kvar', ndCode: t1.nd?.qLoss_kvar })}</strong>
        </div>

        <div class="mt-2 flex-between">
          <span class="text-xs muted">${summary.alarms.activeCount === 0 ? 'Sin alarmas activas' : `${summary.alarms.activeCount} alarma(s) activa(s)`}</span>
          <button type="button" class="btn btn-sm" data-nav="alarms">Ver alarmas</button>
        </div>
      </section>
    </div>

    <!-- Tendencias en vivo -->
    <div class="grid grid-2 mt-2">
      <section class="card">
        <h2 class="card-title"><span>Tendencia P / Q — ${esc(pm00Label)}</span><span class="text-xs muted">${history.length} muestras</span></h2>
        ${pChart}
      </section>
      <section class="card">
        <h2 class="card-title"><span>Tendencia de tensión eléctrica — Barra TG</span><span class="text-xs muted">Nominal ${formatNumber(vNom, 1, { unit: 'V' })}</span></h2>
        ${vChart}
      </section>
    </div>
  `;
}
