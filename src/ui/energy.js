// EnerLab Industrial — vista de Gestión Energética, tarifa didáctica en S/ y comparación base vs. optimizada (H4, C01, P-8).
// Consume exclusivamente resultados del motor y de src/core/tariff.js + comparison.js.

import { calculateTariffCost } from '../core/tariff.js';
import { formatCurrency, formatNumber, formatPercent } from '../format/number.js';
import { getMeterLabel } from '../format/labels.js';
import { clampBarWidth, esc } from './ui-helpers.js';

export function renderEnergyView({
  summary,
  modelMeta,
  tariff,
  activeBundle,
  comparisonState,
  lastNotice = null,
}) {
  if (!summary || !modelMeta) return `<div class="card">Cargando gestión energética…</div>`;

  // Si el usuario tiene cargado un lote de históricos (p. ej. 24 h / 7 d / 30 d), evaluamos la tarifa sobre ese periodo;
  // en caso contrario sobre el acumulado de la sesión en vivo.
  const srcSummary = activeBundle?.session?.summary ?? summary;
  const srcLabel = activeBundle
    ? `Periodo cargado: ${activeBundle.session.title}`
    : `Sesión en vivo (${formatNumber(summary.t_s / 3600, 2, { unit: 'h' })})`;

  const cost = calculateTariffCost(srcSummary.energy, srcSummary.production, tariff,
    srcSummary.status ?? activeBundle?.session?.status ?? 'incompleta');
  const unit = srcSummary.production?.unit ?? modelMeta.production?.unit ?? 'L';
  const feeders = ['PM-01', 'PM-02', 'PM-03', 'PM-04', 'PM-05', 'PM-06'];
  const totalFeederE = feeders.reduce((a, id) => a + (srcSummary.energy.meters[id]?.eP_kWh ?? 0), 0);

  const feederRows = feeders
    .map((id) => {
      const m = srcSummary.energy.meters[id];
      const share = totalFeederE > 0 ? (100 * m.eP_kWh) / totalFeederE : 0;
      return `<tr>
        <td><strong>${esc(getMeterLabel(id, modelMeta))}</strong></td>
        <td class="num">${formatNumber(m.eP_kWh, 2, { unit: 'kWh' })}</td>
        <td class="num">${formatNumber(m.eQind_kvarh, 2, { unit: 'kvarh' })}</td>
        <td class="num">${formatNumber(m.maxDemand_kW, 2, { unit: 'kW', ndCode: m.nd?.maxDemand_kW })}</td>
        <td style="min-width:95px"><div class="bar-track"><div class="bar-fill" style="width:${clampBarWidth(share)}%"></div></div></td>
        <td class="num">${formatPercent(share, 1)}</td>
      </tr>`;
    })
    .join('');

  const cmp = comparisonState?.result?.comparison ?? null;
  const cmpRunning = Boolean(comparisonState?.running);

  const cmpSection = cmp
    ? (() => {
        const bT = cmp.base.tariff;
        const oT = cmp.optimized.tariff;
        const d = cmp.deltas;
        return `
          <div class="notice ${cmp.comparable ? 'notice-info' : 'notice-danger'} mt-2">
            <div>
              <strong>Estado de equivalencia (P-8): ${cmp.comparable ? 'COMPARABLE' : 'NO COMPARABLE'}</strong>
              <div class="text-xs">Producción real: Base <span class="num">${formatNumber(cmp.productionCheck.baseActual, 0, { unit })}</span> vs. Optimizada <span class="num">${formatNumber(cmp.productionCheck.optimizedActual, 0, { unit })}</span> (diferencia <span class="num">${formatPercent(cmp.productionCheck.diffRel * 100, 2)}</span>, tolerancia ±0,5 %).</div>
              ${cmp.reasons.length ? `<ul style="margin:4px 0 0; padding-left:18px" class="text-xs">${cmp.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
            </div>
          </div>

          <div class="table-wrap mt-2">
            <table class="data-table">
              <thead>
                <tr><th>Indicador (${esc(bT.billingPoint)})</th><th class="num">Base (sin banco)</th><th class="num">Optimizada</th><th class="num">Variación</th></tr>
              </thead>
              <tbody>
                <tr><td>Energía activa</td><td class="num">${formatNumber(bT.energy.eP_kWh, 2, { unit: 'kWh' })}</td><td class="num">${formatNumber(oT.energy.eP_kWh, 2, { unit: 'kWh' })}</td><td class="num">${formatNumber(d.energyP_kWh, 2, { unit: 'kWh', signed: true })}</td></tr>
                <tr><td>Pérdidas internas (T1 + alim.)</td><td class="num">${formatNumber(bT.energy.lossP_kWh, 2, { unit: 'kWh' })}</td><td class="num">${formatNumber(oT.energy.lossP_kWh, 2, { unit: 'kWh' })}</td><td class="num">${formatNumber(d.lossP_kWh, 2, { unit: 'kWh', signed: true })}</td></tr>
                <tr><td>Reactiva inductiva excedente</td><td class="num">${formatNumber(bT.energy.qExcess_kvarh, 2, { unit: 'kvarh' })}</td><td class="num">${formatNumber(oT.energy.qExcess_kvarh, 2, { unit: 'kvarh' })}</td><td class="num">${formatNumber(d.qExcess_kvarh, 2, { unit: 'kvarh', signed: true })}</td></tr>
                <tr><td>Demanda facturable (${esc(bT.demandBasis)})</td><td class="num">${formatNumber(bT.demand.billable_kW, 2, { unit: 'kW', ndCode: bT.nd?.demandBillable_kW })}</td><td class="num">${formatNumber(oT.demand.billable_kW, 2, { unit: 'kW', ndCode: oT.nd?.demandBillable_kW })}</td><td class="num">${formatNumber(d.demandBillable_kW, 2, { unit: 'kW', signed: true })}</td></tr>
                <tr><td>Producción real</td><td class="num">${formatNumber(bT.kpis.productionTotal, 0, { unit })}</td><td class="num">${formatNumber(oT.kpis.productionTotal, 0, { unit })}</td><td class="num">${formatNumber(cmp.productionCheck.diffAbs, 0, { unit, signed: true })}</td></tr>
                <tr><td>IDE (${esc(bT.billingPoint)})</td><td class="num">${formatNumber(bT.kpis.ide_kWh_per_unit, 3, { unit: `kWh/${unit}`, ndCode: bT.nd?.ide_kWh_per_unit })}</td><td class="num">${formatNumber(oT.kpis.ide_kWh_per_unit, 3, { unit: `kWh/${unit}`, ndCode: oT.nd?.ide_kWh_per_unit })}</td><td class="num">${formatNumber(d.ide_kWh_per_unit, 4, { unit: `kWh/${unit}`, signed: true })}</td></tr>
                <tr><td><strong>${bT.partial || oT.partial ? 'Costos parciales' : 'Costo del periodo'} (${esc(bT.currency)})</strong></td><td class="num fw-600">${formatCurrency(bT.costs.total_S)}</td><td class="num fw-600">${formatCurrency(oT.costs.total_S)}</td><td class="num fw-600">${cmp.comparable ? `${formatCurrency(d.savings_S)} ahorro (${formatPercent(d.savings_pct, 2)})` : 'No comparable'}</td></tr>
                <tr><td>Alarmas registradas</td><td class="num">${cmp.base.alarmsTotal}</td><td class="num">${cmp.optimized.alarmsTotal}</td><td class="num">—</td></tr>
              </tbody>
            </table>
          </div>
        `;
      })()
    : `<p class="text-sm muted mt-2">Este ensayo sustituye las órdenes del banco y conserva las perturbaciones del escenario. Ejecute una comparación para contrastar la planta sin compensación frente al banco automático bajo idéntica semilla, ambiente y producción solicitada.</p>`;

  return `
    <div class="view-header">
      <div>
        <h1>Gestión energética, tarifa didáctica y comparación</h1>
        <p>${esc(srcLabel)} · <span class="badge badge-warn">Tarifa de ejemplo NO vigente</span></p>
      </div>
      <div class="flex-row">
        ${activeBundle ? `<button type="button" class="btn btn-sm" data-action="energy-use-live">Usar sesión en vivo</button>` : ''}
        <button type="button" class="btn btn-sm" data-nav="history">Ir a Históricos (24 h / 7 d / 30 d)</button>
      </div>
    </div>

    ${lastNotice ? `<div class="notice notice-info mb-2" role="status">${esc(lastNotice.message)}</div>` : ''}

    <!-- Tarifa configurable + Costo estimado e indicadores -->
    <div class="grid grid-2">
      <section class="card">
        <h2 class="card-title"><span>Tarifa industrial didáctica</span><span class="text-xs muted">S/ · ejemplo</span></h2>
<p class="text-sm">${esc(tariff.billingPoint)} · Energía en punta y fuera de punta, S/ ${formatNumber(tariff.t_HP_S_per_kWh, 2)} y S/ ${formatNumber(tariff.t_FP_S_per_kWh, 2)} por kWh.</p>
        <p class="text-sm">Demanda ${tariff.demandBasis === 'punta' ? 'en punta' : 'total'} a S/ ${formatNumber(tariff.t_D_S_per_kW, 2)} por kW. Reactiva excedente sobre el ${formatNumber(tariff.alpha * 100, 1)} % a S/ ${formatNumber(tariff.t_Q_S_per_kvarh, 3)} por kvarh.</p>

      </section>

      <section class="card">
        <h2 class="card-title"><span>Estimación económica e indicadores</span><span class="badge badge-info">${esc(cost.billingPoint)}</span></h2>
        <div class="text-xs muted mb-2">${esc(cost.periodLabel)}</div>
        <div class="table-wrap">
          <table class="data-table">
            <tbody>
              <tr><td>Energía punta (${formatNumber(cost.energy.eHP_kWh, 2, { unit: 'kWh' })})</td><td class="num">${formatCurrency(cost.costs.energyHP_S)}</td></tr>
              <tr><td>Energía fuera de punta (${formatNumber(cost.energy.eFP_kWh, 2, { unit: 'kWh' })})</td><td class="num">${formatCurrency(cost.costs.energyFP_S)}</td></tr>
              <tr><td>Demanda facturable (${formatNumber(cost.demand.billable_kW, 2, { unit: 'kW', ndCode: cost.nd?.demandBillable_kW })})</td><td class="num">${formatCurrency(cost.costs.demand_S)}</td></tr>
              <tr><td>Reactiva ind. excedente (${formatNumber(cost.energy.qExcess_kvarh, 2, { unit: 'kvarh' })})</td><td class="num">${formatCurrency(cost.costs.reactiveExcess_S)}</td></tr>
              <tr><td><strong>${cost.partial ? 'Costo parcial' : 'Total del periodo completo'}</strong></td><td class="num fw-600" style="font-size:15px">${formatCurrency(cost.costs.total_S)}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="grid grid-3 mt-2 text-xs">
          <div>Costo específico:<br/><strong class="num">${formatCurrency(cost.kpis.costPerKwh_S, { ndCode: cost.nd?.costPerKwh_S })} / kWh</strong></div>
          <div>IDE (${esc(cost.billingPoint)}):<br/><strong class="num">${formatNumber(cost.kpis.ide_kWh_per_unit, 3, { unit: `kWh/${unit}`, ndCode: cost.nd?.ide_kWh_per_unit })}</strong></div>
          <div>Costo por unidad (${esc(unit)}):<br/><strong class="num">${formatNumber(cost.kpis.costPerUnit_S, 4, { unit: `S//${unit}`, ndCode: cost.nd?.costPerUnit_S })}</strong></div>
        </div>
        <div class="text-xs muted mt-1">
          Reactiva capacitiva separada (no resta): <strong class="num">${formatNumber(cost.energy.eQcap_kvarh, 2, { unit: 'kvarh' })}</strong> · FP medio equiv.: <strong class="num">${formatNumber(cost.kpis.pfMean, 2, { ndCode: cost.nd?.pfMean })}</strong>
        </div>
      </section>
    </div>

    <!-- Consumo por alimentador -->
    <section class="card mt-2">
      <h2 class="card-title"><span>Consumo por alimentador y proceso</span><span class="text-xs muted">Pérdidas internas: ${formatNumber(cost.energy.lossP_kWh, 2, { unit: 'kWh' })}</span></h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Analizador / Proceso</th><th class="num">Energía activa</th><th class="num">Reactiva ind.</th><th class="num">Demanda máx. 15 min</th><th>Participación</th><th class="num">%</th></tr>
          </thead>
          <tbody>${feederRows}</tbody>
        </table>
      </div>
    </section>

    <!-- Comparación Base vs Optimizada (P-8) -->
    <section class="card mt-2">
      <h2 class="card-title"><span>Ensayo hipotético de compensación (P-8) · sin calificación</span></h2>
      <div class="flex-row">
        <label class="text-xs">Horizonte:
          <select class="select" id="cmp-duration" aria-label="Horizonte de comparación">
            <option value="86400" ${(comparisonState?.duration_s ?? 86400) === 86400 ? 'selected' : ''}>24 horas (1 día)</option>
            <option value="604800" ${comparisonState?.duration_s === 604800 ? 'selected' : ''}>7 días (1 semana)</option>
          </select>
        </label>
        <label class="text-xs">Estrategia optimizada:
          <select class="select" id="cmp-variant" aria-label="Estrategia optimizada">
            <option value="auto-pm00" ${(comparisonState?.variant ?? 'auto-pm00') === 'auto-pm00' ? 'selected' : ''}>Banco automático (PM-00 · FP 0,96)</option>
            <option value="auto-summt" ${comparisonState?.variant === 'auto-summt' ? 'selected' : ''}>Banco automático (SUM-MT · FP 0,96)</option>
            <option value="non-equivalent" ${comparisonState?.variant === 'non-equivalent' ? 'selected' : ''}>Prueba P-8 (corte bombeo → no comparable)</option>
          </select>
        </label>
        <button type="button" class="btn btn-sm btn-primary" data-action="run-compare" ${cmpRunning ? 'disabled' : ''}>
          ${cmpRunning ? `Comparando (${Math.round((comparisonState?.progress ?? 0) * 100)} %)…` : 'Ejecutar comparación'}
        </button>
      </div>
      ${cmpRunning ? `<div class="bar-track mt-2"><div class="bar-fill" style="width:${clampBarWidth((comparisonState?.progress ?? 0) * 100)}%"></div></div>` : ''}
      ${cmpSection}
    </section>
  `;
}
