// EnerLab Industrial — diagrama unifilar interactivo SVG según convenciones IEC 60617 (A.1–A.5).
// Decimales de visualización (A.3): FP 2 dec; V y I 1 dec; P, Q, S y E 2 dec (precisión interna intacta).

import { formatNumber, formatPercent, formatPF } from '../format/number.js';
import { BREAKER_LABELS, BREAKER_SIDE_LABELS, CONDITION_LABELS, getMeterLabel, getMeterShortName } from '../format/labels.js';
import { breakerBadgeClass, esc, loadingBadgeClass } from './ui-helpers.js';

const FEEDER_XS = [96, 256, 416, 576, 736, 896];

function buildFeeders(modelMeta) {
  const fBranches = (modelMeta?.branches ?? []).filter((b) => b.kind === 'alimentador');
  return fBranches.slice(0, 6).map((br, idx) => {
    const meter = (modelMeta?.meters ?? []).find((m) => m.branch === br.id) ?? { id: `PM-0${idx + 1}` };
    const hasAux = (modelMeta?.loads ?? []).some((l) => l.feeder === br.id && l.kind === 'agregada');
    const short = getMeterShortName(meter.id, modelMeta);
    return {
      id: br.id,
      q: br.breaker,
      pm: meter.id,
      bus: br.to,
      label: short.length > 18 ? `${short.slice(0, 17)}…` : short,
      x: FEEDER_XS[idx] ?? 96 + idx * 160,
      hasAux,
    };
  });
}

function wireColor(energized, side = 'BT', condition = 'normal') {
  if (!energized) return 'var(--scada-off)';
  if (condition === 'subtension-severa' || condition === 'sobrecarga') return 'var(--scada-trip)';
  if (condition === 'subtension' || condition === 'sobretension' || condition === 'aviso') return 'var(--warn)';
  return side === 'MT' ? 'var(--scada-mt)' : 'var(--scada-bt)';
}

/** Símbolo IEC 60617 de interruptor automático (contacto con cruz ×, cuchilla pivotante y estado). */
function breakerIEC({ id, x, y, state, selected }) {
  const closed = state === 'cerrado';
  const tripped = state === 'disparado';
  const col = tripped ? 'var(--scada-trip)' : closed ? 'var(--scada-ok)' : 'var(--scada-off)';
  const tag = tripped ? 'DISP.' : closed ? 'CERR.' : 'ABIER.';
  return `
    <g class="scada-hit ${selected ? 'selected' : ''}" data-select-asset="${id}" tabindex="0" role="button" aria-label="Interruptor ${id}: ${BREAKER_LABELS[state]}">
      <rect class="scada-outline" x="${x - 20}" y="${y - 20}" width="40" height="40" rx="5" fill="var(--scada-card)" stroke="${selected ? 'var(--accent)' : 'var(--border-strong)'}" stroke-width="${selected ? 2.2 : 1.1}"/>
      <!-- Terminales superior e inferior -->
      <line x1="${x}" y1="${y - 20}" x2="${x}" y2="${y - 9}" stroke="${col}" stroke-width="2.2"/>
      <line x1="${x}" y1="${y + 9}" x2="${x}" y2="${y + 20}" stroke="${col}" stroke-width="2.2"/>
      <!-- Cruz IEC de poder de corte bajo carga en contacto fijo superior -->
      <line x1="${x - 4.5}" y1="${y - 13.5}" x2="${x + 4.5}" y2="${y - 4.5}" stroke="${col}" stroke-width="1.8"/>
      <line x1="${x + 4.5}" y1="${y - 13.5}" x2="${x - 4.5}" y2="${y - 4.5}" stroke="${col}" stroke-width="1.8"/>
      <!-- Pivote inferior -->
      <circle cx="${x}" cy="${y + 9}" r="2.4" fill="${col}"/>
      <!-- Cuchilla móvil (vertical si cerrado, basculada a la izquierda si abierto/disparado) -->
      ${closed
        ? `<line x1="${x}" y1="${y + 9}" x2="${x}" y2="${y - 9}" stroke="${col}" stroke-width="2.8"/>`
        : `<line x1="${x}" y1="${y + 9}" x2="${x - 11}" y2="${y - 7}" stroke="${col}" stroke-width="2.5"/>`}
      ${tripped ? `<text x="${x + 9}" y="${y + 4}" fill="var(--scada-trip)" font-size="11" font-weight="800">!</text>` : ''}
      <text x="${x + 26}" y="${y - 2}" class="scada-label" font-size="10.5">${id}</text>
      <text x="${x + 26}" y="${y + 10}" fill="${col}" font-family="var(--font-mono)" font-size="9" font-weight="700">${tag}</text>
    </g>
  `;
}

function renderInspector({ assetId, snapshot, modelMeta, feeders }) {
  const b = snapshot.buses;
  const brs = snapshot.branches;
  const ms = snapshot.meters;
  const vMT_kV = (modelMeta?.vMT_V ?? 22900) / 1000;
  const vBT_V = modelMeta?.vBT_V ?? 380;
  const sn_kVA = modelMeta?.transformer?.sn_kVA ?? 1600;
  const bankTotal = (modelMeta?.bank?.steps ?? 8) * (modelMeta?.bank?.stepKvar ?? 50);

  if (assetId === 'RED') {
    const mt = b.MT;
    return `
      <h2 class="card-title"><span>Red pública ${formatNumber(vMT_kV, 1)} kV · 60 Hz</span><span class="badge ${mt.energized ? 'badge-ok' : 'badge-danger'}">${mt.energized ? 'Con suministro' : 'Interrumpida'}</span></h2>
      <p class="text-sm">Barra MT: <strong class="num">${formatNumber(mt.vLL_V / 1000, 1, { unit: 'kV', ndCode: mt.nd?.vLL_V })}</strong> (<span class="num">${formatNumber(mt.v_pu, 2, { unit: 'pu' })}</span>) · f: <strong class="num">${formatNumber(mt.f_Hz, 1, { unit: 'Hz', ndCode: mt.nd?.f_Hz })}</strong></p>
      <p class="text-xs muted">${esc(getMeterLabel('SUM-MT', modelMeta))}: P = <strong class="num">${formatNumber(ms['SUM-MT'].p_kW, 2, { unit: 'kW', ndCode: ms['SUM-MT'].nd?.p_kW })}</strong> · Q = <strong class="num">${formatNumber(ms['SUM-MT'].q_kvar, 2, { unit: 'kvar', ndCode: ms['SUM-MT'].nd?.q_kvar })}</strong> · FP = <strong class="num">${formatPF(ms['SUM-MT'].pf, ms['SUM-MT'].pfType, ms['SUM-MT'].nd?.pf, 2)}</strong></p>

    `;
  }

  if (assetId === 'T1') {
    const t1 = brs.T1;
    return `
      <h2 class="card-title"><span>Transformador T1 · ${formatNumber(sn_kVA, 0)} kVA</span><span class="badge ${loadingBadgeClass(t1.loadingClass)}">${esc(CONDITION_LABELS[t1.loadingClass] ?? 'N/D')}</span></h2>
      <ul class="plant-specs">
        <li>Conexión / relación: <strong>Δ / Yₙ · ${formatNumber(vMT_kV, 1)} kV / ${formatNumber(vBT_V, 0)} V</strong> (Iₙ₂ = ${formatNumber(modelMeta.transformer.iNomSec_A, 1, { unit: 'A' })})</li>
        <li>Cargabilidad oficial (I/Iₙ): <strong class="num">${formatPercent(t1.loading_pct, 1, t1.nd?.loading_pct)}</strong> (ref. S/Sₙ: ${formatPercent(t1.sRatio_pct, 1)})</li>
        <li>Corriente primaria / secundaria: <strong class="num">${formatNumber(t1.iPrim_A, 1, { unit: 'A' })}</strong> / <strong class="num">${formatNumber(t1.iSec_A, 1, { unit: 'A' })}</strong></li>
        <li>Tensión T1S (aguas arriba Q-BT): <strong class="num">${formatNumber(b.T1S.vLL_V, 1, { unit: 'V', ndCode: b.T1S.nd?.vLL_V })}</strong></li>
        <li>Pérdidas activas / reactivas: <strong class="num">${formatNumber(t1.pLoss_kW, 2, { unit: 'kW', ndCode: t1.nd?.pLoss_kW })}</strong> / <strong class="num">${formatNumber(t1.qLoss_kvar, 2, { unit: 'kvar', ndCode: t1.nd?.qLoss_kvar })}</strong></li>
      </ul>
    `;
  }

  if (assetId === 'BC1') {
    const bank = snapshot.bank;
    const manual = bank.mode === 'manual';
    const stepBtns = Array.from({ length: modelMeta.bank.steps + 1 }, (_, n) => {
      const cls = bank.stepsOn === n ? 'active' : n > 0 && n <= bank.stepsOn ? 'on' : '';
      return `<button type="button" class="step-btn ${cls}" data-action="bank-steps" data-steps="${n}" ${manual ? '' : 'disabled'}>${n}</button>`;
    }).join('');
    return `
      <h2 class="card-title"><span>Banco BC1 · ${formatNumber(bankTotal, 0)} kvar (${modelMeta.bank.steps}×${modelMeta.bank.stepKvar})</span><span class="badge ${bank.energized ? 'badge-ok' : 'badge-off'}">${bank.energized ? 'Energizado' : 'Sin tensión'}</span></h2>
      <ul class="plant-specs">
        <li>Modo: <strong>${bank.mode === 'auto' ? 'Automático' : 'Manual'}</strong> · Etapas: <strong class="num">${bank.stepsOn} / ${modelMeta.bank.steps}</strong></li>
        <li>Q efectiva a ${formatNumber(bank.vLL_V, 1, { unit: 'V', ndCode: bank.nd?.vLL_V })}: <strong class="num">${formatNumber(bank.q_kvar, 2, { unit: 'kvar', ndCode: bank.nd?.q_kvar })}</strong></li>
        <li>FP objetivo: <strong class="num">${formatNumber(bank.targetPf, 2)} ind.</strong> · PM-00: <strong class="num">${formatPF(ms['PM-00'].pf, ms['PM-00'].pfType, ms['PM-00'].nd?.pf, 2)}</strong></li>
      </ul>
      <div class="flex-row mt-2">
        <button type="button" class="btn btn-sm ${bank.mode === 'auto' ? 'btn-primary' : ''}" data-action="bank-mode" data-mode="auto">Automático</button>
        <button type="button" class="btn btn-sm ${bank.mode === 'manual' ? 'btn-primary' : ''}" data-action="bank-mode" data-mode="manual">Manual</button>
      </div>
      <div class="step-grid mt-2">${stepBtns}</div>
    `;
  }

  if (assetId && assetId in snapshot.breakers) {
    const st = snapshot.breakers[assetId];
    const br = modelMeta.branches.find((x) => x.breaker === assetId);
    const upBus = br ? b[br.from] : b[modelMeta.bank.bus];
    const dnBus = br ? b[br.to] : null;
    const dnMeter = br ? modelMeta.meters.find((m) => m.branch === br.id && m.voltageRef !== 'bus') : null;
    const upMeter = br ? modelMeta.meters.find((m) => m.branch === br.id && m.voltageRef === 'bus') : null;

    return `
      <h2 class="card-title"><span>Interruptor ${esc(assetId)}</span><span class="badge ${breakerBadgeClass(st)}">${esc(BREAKER_LABELS[st])}</span></h2>
      <div class="notice mt-1">
        <div>
          <div><strong>Aguas arriba (${esc(br ? br.from : modelMeta.bank.bus)}):</strong> V = <span class="num">${formatNumber(upBus.vLL_V, 1, { unit: 'V', ndCode: upBus.nd?.vLL_V })}</span> · f = <span class="num">${formatNumber(upBus.f_Hz, 1, { unit: 'Hz', ndCode: upBus.nd?.f_Hz })}</span></div>
          ${upMeter ? `<div class="text-xs muted">${esc(getMeterLabel(upMeter.id, modelMeta))} (${esc(BREAKER_SIDE_LABELS['aguas-arriba'])}): P = ${formatNumber(ms[upMeter.id].p_kW, 2, { unit: 'kW' })}, FP = ${formatPF(ms[upMeter.id].pf, ms[upMeter.id].pfType, ms[upMeter.id].nd?.pf, 2)}</div>` : ''}
          <div class="mt-1"><strong>Aguas abajo (${esc(dnBus ? br.to : 'BC1')}):</strong>
            ${dnBus
              ? `V = <span class="num">${formatNumber(dnBus.vLL_V, 1, { unit: 'V', ndCode: dnBus.nd?.vLL_V })}</span> · f = <span class="num">${formatNumber(dnBus.f_Hz, 1, { unit: 'Hz', ndCode: dnBus.nd?.f_Hz })}</span>`
              : `V = <span class="num">${formatNumber(snapshot.bank.vLL_V, 1, { unit: 'V' })}</span> · Q = <span class="num">${formatNumber(snapshot.bank.q_kvar, 2, { unit: 'kvar' })}</span>`}
          </div>
          ${dnMeter ? `<div class="text-xs muted">${esc(getMeterLabel(dnMeter.id, modelMeta))} (${esc(BREAKER_SIDE_LABELS['aguas-abajo'])}): V = ${formatNumber(ms[dnMeter.id].vLL_V, 1, { unit: 'V' })}, I = ${formatNumber(ms[dnMeter.id].i_A, 1, { unit: 'A' })}</div>` : ''}
        </div>
      </div>

      <div class="flex-row mt-2">
        <button type="button" class="btn btn-danger" data-action="breaker-open" data-target="${esc(assetId)}" ${st !== 'cerrado' ? 'disabled' : ''}>Abrir ${esc(assetId)}</button>
        <button type="button" class="btn btn-ok" data-action="breaker-close" data-target="${esc(assetId)}" ${st !== 'abierto' ? 'disabled' : ''}>Cerrar ${esc(assetId)}</button>
        <button type="button" class="btn btn-warn" data-action="breaker-reset" data-target="${esc(assetId)}" ${st !== 'disparado' ? 'disabled' : ''}>Rearmar disparo</button>
      </div>
    `;
  }

  const fd = feeders.find((x) => x.id === assetId);
  if (fd) {
    const fBr = brs[fd.id];
    const pm = ms[fd.pm];
    const bus = b[fd.bus];
    return `
      <h2 class="card-title"><span>${esc(getMeterLabel(fd.pm, modelMeta))}</span><span class="badge ${loadingBadgeClass(fBr.loadingClass)}">${esc(CONDITION_LABELS[fBr.loadingClass] ?? 'N/D')}</span></h2>
      <ul class="plant-specs">
        <li>Cabecera (${esc(fd.pm)}) / Barra ${esc(fd.bus)}: <strong class="num">${formatNumber(pm.vLL_V, 1, { unit: 'V', ndCode: pm.nd?.vLL_V })}</strong> / <strong class="num">${formatNumber(bus.vLL_V, 1, { unit: 'V', ndCode: bus.nd?.vLL_V })}</strong></li>
        <li>Corriente / Iₘₐₓ: <strong class="num">${formatNumber(fBr.i_A, 1, { unit: 'A', ndCode: fBr.nd?.i_A })}</strong> / <strong class="num">${formatNumber(fBr.iMax_A, 1, { unit: 'A' })}</strong> (${formatPercent(fBr.loading_pct, 1, fBr.nd?.loading_pct)})</li>
        <li>Potencia P / Q: <strong class="num">${formatNumber(pm.p_kW, 2, { unit: 'kW', ndCode: pm.nd?.p_kW })}</strong> / <strong class="num">${formatNumber(pm.q_kvar, 2, { unit: 'kvar', ndCode: pm.nd?.q_kvar })}</strong> · FP: <strong class="num">${formatPF(pm.pf, pm.pfType, pm.nd?.pf, 2)}</strong></li>
        <li>Pérdidas alimentador: <strong class="num">${formatNumber(fBr.pLoss_kW, 2, { unit: 'kW', ndCode: fBr.nd?.pLoss_kW })}</strong></li>
      </ul>
      <div class="flex-row mt-2">
        <button type="button" class="btn btn-sm" data-select-asset="${esc(fd.q)}">Maniobrar ${esc(fd.q)}</button>
        <button type="button" class="btn btn-sm" data-action="open-meter" data-meter="${esc(fd.pm)}">Abrir ${esc(fd.pm)}</button>
        <button type="button" class="btn btn-sm" data-nav="processes">Controlar cargas</button>
      </div>
    `;
  }

  return `<h2 class="card-title">Inspección y maniobras</h2><p class="muted text-sm">Seleccione un elemento del diagrama unifilar para inspeccionar sus mediciones o ejecutar maniobras.</p>`;
}

export function renderOneLineView({ snapshot, modelMeta, selectedAsset = 'Q-BT', lastNotice = null }) {
  if (!snapshot || !modelMeta) return `<div class="card">Cargando diagrama unifilar…</div>`;

  const b = snapshot.buses;
  const brs = snapshot.branches;
  const ms = snapshot.meters;
  const bk = snapshot.breakers;
  const feeders = buildFeeders(modelMeta);
  const vMT_kV = (modelMeta.vMT_V ?? 22900) / 1000;
  const vBT_V = modelMeta.vBT_V ?? 380;
  const sn_kVA = modelMeta.transformer?.sn_kVA ?? 1600;
  const bankTotal = (modelMeta.bank?.steps ?? 8) * (modelMeta.bank?.stepKvar ?? 50);

  const colMT = wireColor(b.MT.energized, 'MT', b.MT.condition);
  const colT1P = wireColor(b.T1P.energized, 'MT', b.T1P.condition);
  const colT1S = wireColor(b.T1S.energized, 'BT', b.T1S.condition);
  const colTG = wireColor(b.TG.energized, 'BT', b.TG.condition);
  const colBC = wireColor(snapshot.bank.energized, 'BT', b.TG.condition);

  const feederElements = feeders.map((f) => {
    const fBr = brs[f.id];
    const pm = ms[f.pm];
    const bus = b[f.bus];
    const colF = wireColor(fBr.energized, 'BT', fBr.loadingClass === 'sobrecarga' ? 'sobrecarga' : bus.condition);
    const selF = selectedAsset === f.id;
    return `
      <line x1="${f.x}" y1="306" x2="${f.x}" y2="330" stroke="${colTG}" stroke-width="2.4"/>
      ${breakerIEC({ id: f.q, x: f.x, y: 350, state: bk[f.q], selected: selectedAsset === f.q })}
      <line x1="${f.x}" y1="370" x2="${f.x}" y2="446" stroke="${colF}" stroke-width="2.4"/>
      <!-- Círculo IEC de analizador PM-0x + ficha minimalista -->
      <circle cx="${f.x}" cy="382" r="4" fill="${colF}"/>
      <g class="scada-hit ${selF ? 'selected' : ''}" data-select-asset="${f.id}" tabindex="0" role="button" aria-label="${esc(getMeterLabel(f.pm, modelMeta))}">
        <rect class="scada-outline" x="${f.x - 68}" y="392" width="136" height="44" rx="5" fill="var(--scada-card)" stroke="${colF}" stroke-width="1.3"/>
        <text x="${f.x - 60}" y="407" class="scada-label" font-size="10">${esc(f.pm)} · ${esc(f.label)}</text>
        <text x="${f.x - 60}" y="420" class="scada-mono" font-size="9.8">${formatNumber(pm.p_kW, 2, { unit: 'kW', shortNd: true })} · ${formatNumber(pm.i_A, 1, { unit: 'A', shortNd: true })}</text>
        <text x="${f.x - 60}" y="431" class="scada-muted" font-size="9">FP ${formatNumber(pm.pf, 2, { shortNd: true })} · ${formatPercent(fBr.loading_pct, 0)} Iₘₐₓ</text>
      </g>
      <!-- Barra de carga B-A0x -->
      <line x1="${f.x - 36}" y1="448" x2="${f.x + 36}" y2="448" stroke="${colF}" stroke-width="3.6" stroke-linecap="round"/>
      <text x="${f.x}" y="463" text-anchor="middle" class="scada-mono" font-size="9.5">${esc(f.bus)}: ${formatNumber(bus.vLL_V, 1, { unit: 'V', shortNd: true })}</text>
      <line x1="${f.x}" y1="448" x2="${f.x}" y2="477" stroke="${colF}" stroke-width="2"/>
      <!-- Símbolo IEC motor trifásico M 3~ (y auxiliares en A06) -->
      <g class="scada-hit ${selF ? 'selected' : ''}" data-select-asset="${f.id}">
        <circle class="scada-outline" cx="${f.x}" cy="498" r="20" fill="var(--scada-card)" stroke="${colF}" stroke-width="2"/>
        <text x="${f.x}" y="497" text-anchor="middle" class="scada-label" font-size="13">M</text>
        <text x="${f.x}" y="510" text-anchor="middle" class="scada-muted" font-size="8.5">3~</text>
        ${f.hasAux ? `<rect x="${f.x + 24}" y="486" width="26" height="22" rx="3" fill="var(--scada-card)" stroke="${colF}" stroke-width="1.4"/><text x="${f.x + 37}" y="501" text-anchor="middle" class="scada-muted" font-size="8.5">Aux</text><line x1="${f.x + 20}" y1="497" x2="${f.x + 24}" y2="497" stroke="${colF}" stroke-width="1.5"/>` : ''}
      </g>
    `;
  }).join('');

  return `
    <div class="view-header">
      <div>
        <h1>Diagrama unifilar interactivo (IEC 60617) — ${esc(modelMeta.name ?? 'Planta industrial')}</h1>
        <p>Seleccione interruptores, transformador, banco o alimentadores para inspeccionar tensiones y ejecutar maniobras.</p>
      </div>
      <div class="flex-row text-xs">
        <span class="badge badge-ok">Normal</span>
        <span class="badge badge-warn">Aviso / Subtensión</span>
        <span class="badge badge-danger">Sobrecarga / Disparado</span>
        <span class="badge badge-off">Sin tensión / Abierto</span>
      </div>
    </div>

    ${lastNotice ? `<div class="notice ${lastNotice.status === 'rechazado' ? 'notice-danger' : 'notice-info'} mb-2" role="status">${esc(lastNotice.message)}</div>` : ''}

    <div class="grid grid-scada">
      <div class="scada-frame">
        <svg class="scada-svg" viewBox="0 0 1050 532" role="img" aria-label="Diagrama unifilar eléctrico IEC de ${esc(modelMeta.name ?? 'planta industrial')}">
          <!-- Fuente Red Pública IEC (círculo ~ 3~ 60 Hz) -->
          <g class="scada-hit ${selectedAsset === 'RED' ? 'selected' : ''}" data-select-asset="RED" tabindex="0" role="button" aria-label="Red pública ${formatNumber(vMT_kV, 1)} kV">
            <circle class="scada-outline" cx="455" cy="30" r="19" fill="var(--scada-card)" stroke="${colMT}" stroke-width="2.2"/>
            <path d="M 444 30 Q 449.5 22 455 30 T 466 30" fill="none" stroke="${colMT}" stroke-width="2.2"/>
            <rect x="484" y="12" width="248" height="38" rx="6" fill="var(--scada-card)" stroke="${colMT}" stroke-width="1.3"/>
            <text x="494" y="28" class="scada-label" font-size="11">RED PÚBLICA · ${formatNumber(vMT_kV, 1)} kV · 3~ ${formatNumber(b.MT.f_Hz, 0, { unit: 'Hz', shortNd: true })}</text>
            <text x="494" y="42" class="scada-mono" font-size="9.8">SUM-MT: ${formatNumber(ms['SUM-MT'].p_kW, 2, { unit: 'kW', shortNd: true })} · FP ${formatNumber(ms['SUM-MT'].pf, 2, { shortNd: true })}</text>
          </g>
          <line x1="455" y1="49" x2="455" y2="72" stroke="${colMT}" stroke-width="3"/>

          <!-- Barra MT -->
          <line x1="360" y1="72" x2="550" y2="72" stroke="${colMT}" stroke-width="4.5" stroke-linecap="round"/>
          <text x="350" y="76" text-anchor="end" class="scada-mono" font-size="10">Barra MT: ${formatNumber(b.MT.vLL_V / 1000, 1, { unit: 'kV', shortNd: true })}</text>

          <!-- Interruptor Q-MT (IEC) -->
          <line x1="455" y1="72" x2="455" y2="88" stroke="${colMT}" stroke-width="2.5"/>
          ${breakerIEC({ id: 'Q-MT', x: 455, y: 108, state: bk['Q-MT'], selected: selectedAsset === 'Q-MT' })}
          <line x1="455" y1="128" x2="455" y2="144" stroke="${colT1P}" stroke-width="2.5"/>

          <!-- Transformador T1 (IEC dos círculos Δ / Yn con neutro a tierra) -->
          <g class="scada-hit ${selectedAsset === 'T1' ? 'selected' : ''}" data-select-asset="T1" tabindex="0" role="button" aria-label="Transformador T1 ${formatNumber(sn_kVA, 0)} kVA">
            <circle class="scada-outline" cx="455" cy="164" r="20" fill="var(--scada-card)" stroke="${colT1P}" stroke-width="2.2"/>
            <text x="455" y="164" text-anchor="middle" class="scada-muted" font-size="11">Δ</text>
            <circle class="scada-outline" cx="455" cy="190" r="20" fill="none" stroke="${colT1S}" stroke-width="2.2"/>
            <text x="455" y="196" text-anchor="middle" class="scada-muted" font-size="10.5">Yₙ</text>
            <!-- Símbolo IEC tierra del neutro secundario -->
            <line x1="475" y1="190" x2="486" y2="190" stroke="${colT1S}" stroke-width="1.5"/>
            <line x1="486" y1="190" x2="486" y2="201" stroke="${colT1S}" stroke-width="1.5"/>
            <line x1="480" y1="201" x2="492" y2="201" stroke="${colT1S}" stroke-width="1.5"/>
            <line x1="482.5" y1="204.5" x2="489.5" y2="204.5" stroke="${colT1S}" stroke-width="1.3"/>
            <line x1="484.5" y1="208" x2="487.5" y2="208" stroke="${colT1S}" stroke-width="1.1"/>
            <!-- Ficha T1 -->
            <rect x="502" y="149" width="232" height="54" rx="6" fill="var(--scada-card)" stroke="${colT1S}" stroke-width="1.3"/>
            <text x="512" y="166" class="scada-label" font-size="11">T1 · ${formatNumber(sn_kVA, 0)} kVA (${formatNumber(vMT_kV, 1)} / ${formatNumber(vBT_V / 1000, 2)} kV)</text>
            <text x="512" y="181" class="scada-mono" font-size="10">Cargab.: ${formatPercent(brs.T1.loading_pct, 1)} · I₂: ${formatNumber(brs.T1.iSec_A, 1, { unit: 'A', shortNd: true })}</text>
            <text x="512" y="195" class="scada-muted" font-size="9.5">T1S: ${formatNumber(b.T1S.vLL_V, 1, { unit: 'V', shortNd: true })} · Pérd.: ${formatNumber(brs.T1.pLoss_kW, 2, { unit: 'kW', shortNd: true })}</text>
          </g>

          <!-- Interruptor general BT Q-BT (IEC) -->
          <line x1="455" y1="210" x2="455" y2="228" stroke="${colT1S}" stroke-width="2.5"/>
          ${breakerIEC({ id: 'Q-BT', x: 455, y: 248, state: bk['Q-BT'], selected: selectedAsset === 'Q-BT' })}
          <line x1="455" y1="268" x2="455" y2="304" stroke="${colTG}" stroke-width="3"/>

          <!-- Analizador PM-00 · Tablero General (aguas abajo de Q-BT) -->
          <g class="scada-hit" data-action="open-meter" data-meter="PM-00" tabindex="0" role="button" aria-label="${esc(getMeterLabel('PM-00', modelMeta))}">
            <rect x="132" y="228" width="268" height="54" rx="6" fill="var(--scada-card)" stroke="${colTG}" stroke-width="1.4"/>
            <circle cx="152" cy="255" r="12" fill="none" stroke="${colTG}" stroke-width="1.6"/>
            <text x="152" y="259" text-anchor="middle" class="scada-label" font-size="9">PM</text>
            <text x="172" y="245" class="scada-label" font-size="10.8">${esc(getMeterLabel('PM-00', modelMeta))}</text>
            <text x="172" y="260" class="scada-mono" font-size="10">V ${formatNumber(ms['PM-00'].vLL_V, 1, { unit: 'V', shortNd: true })} · I ${formatNumber(ms['PM-00'].i_A, 1, { unit: 'A', shortNd: true })} · FP ${formatNumber(ms['PM-00'].pf, 2, { shortNd: true })}</text>
            <text x="172" y="274" class="scada-mono" font-size="9.8">P ${formatNumber(ms['PM-00'].p_kW, 2, { unit: 'kW', shortNd: true })} · Q ${formatNumber(ms['PM-00'].q_kvar, 2, { unit: 'kvar', shortNd: true })}</text>
          </g>
          <line x1="400" y1="274" x2="455" y2="274" stroke="${colTG}" stroke-width="1.4" stroke-dasharray="4 3"/>

          <!-- Barra principal TG -->
          <line x1="38" y1="306" x2="995" y2="306" stroke="${colTG}" stroke-width="5.5" stroke-linecap="round"/>
          <text x="42" y="296" class="scada-label" font-size="11.5">BARRA TG (${formatNumber(vBT_V, 0)} V) · ${formatNumber(b.TG.vLL_V, 1, { unit: 'V', shortNd: true })} · ${formatNumber(b.TG.f_Hz, 0, { unit: 'Hz', shortNd: true })}</text>

          <!-- Banco de condensadores BC1 (Q-BC + símbolo IEC condensador escalonado variable) -->
          <line x1="952" y1="306" x2="952" y2="268" stroke="${colTG}" stroke-width="2.4"/>
          ${breakerIEC({ id: 'Q-BC', x: 952, y: 248, state: bk['Q-BC'], selected: selectedAsset === 'Q-BC' })}
          <line x1="952" y1="228" x2="952" y2="196" stroke="${colBC}" stroke-width="2.4"/>
          <g class="scada-hit ${selectedAsset === 'BC1' ? 'selected' : ''}" data-select-asset="BC1" tabindex="0" role="button" aria-label="Banco de condensadores BC1">
            <rect class="scada-outline" x="772" y="114" width="262" height="82" rx="6" fill="var(--scada-card)" stroke="${colBC}" stroke-width="1.5"/>
            <!-- Símbolo IEC condensador variable por etapas + descarga a tierra -->
            <line x1="806" y1="132" x2="806" y2="148" stroke="${colBC}" stroke-width="2"/>
            <line x1="792" y1="148" x2="820" y2="148" stroke="${colBC}" stroke-width="2.8"/>
            <line x1="792" y1="156" x2="820" y2="156" stroke="${colBC}" stroke-width="2.8"/>
            <line x1="806" y1="156" x2="806" y2="174" stroke="${colBC}" stroke-width="2"/>
            <line x1="792" y1="168" x2="820" y2="136" stroke="${colBC}" stroke-width="1.5"/>
            <polygon points="822,134 815,137 819,141" fill="${colBC}"/>
            <line x1="798" y1="174" x2="814" y2="174" stroke="${colBC}" stroke-width="1.4"/>
            <line x1="801" y1="178" x2="811" y2="178" stroke="${colBC}" stroke-width="1.2"/>
            <text x="836" y="135" class="scada-label" font-size="11">BC1 · ${formatNumber(bankTotal, 0)} kvar (${snapshot.bank.mode === 'auto' ? 'AUTO' : 'MAN'})</text>
            <text x="836" y="152" class="scada-mono" font-size="10">Etapas: ${snapshot.bank.stepsOn} / ${modelMeta.bank.steps} · ${formatNumber(snapshot.bank.q_kvar, 2, { unit: 'kvar', shortNd: true })}</text>
            <text x="836" y="168" class="scada-mono" font-size="9.8">FP obj. ${formatNumber(snapshot.bank.targetPf, 2)} · PM-00 ${formatNumber(ms['PM-00'].pf, 2, { shortNd: true })}</text>
            <text x="836" y="183" class="scada-muted" font-size="9">Etapa eff.: ${formatNumber(snapshot.bank.qStepEffective_kvar, 2, { unit: 'kvar' })}</text>
          </g>

          <!-- Seis alimentadores A01..A06 -->
          ${feederElements}
        </svg>
      </div>

      <aside class="card" aria-live="polite">
        ${renderInspector({ assetId: selectedAsset, snapshot, modelMeta, feeders })}
      </aside>
    </div>
  `;
}
