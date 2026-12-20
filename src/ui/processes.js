// EnerLab Industrial — vista de Procesos, control de cargas, producción y banco de condensadores (H3).
// Permite arrancar/parar motores, ajustar carga x/u, controlar compensación manual/automática y producción solicitada.

import { formatNumber, formatPercent, formatPF, formatND } from '../format/number.js';
import { formatDuration } from '../format/datetime.js';
import { LOAD_STATE_LABELS } from '../format/labels.js';
import { clampBarWidth, esc } from './ui-helpers.js';

export function renderProcessesView({ snapshot, summary, modelMeta, selectedFeeder = 'todos', lastNotice = null }) {
  if (!snapshot || !summary) return `<div class="card">Cargando procesos y cargas…</div>`;

  const bank = snapshot.bank;
  const pm00 = snapshot.meters['PM-00'];
  const sumMt = snapshot.meters['SUM-MT'];
  const prod = snapshot.production;
  const env = snapshot.environment;
  const unit = prod?.unit ?? modelMeta.production?.unit ?? 'L';
  const prodStep = Math.max(1, Math.round((prod?.capacity_per_h ?? 100) / 20));
  const plantName = modelMeta.name ?? 'Planta piloto láctea';

  const feeders = modelMeta.branches.filter((b) => b.kind === 'alimentador');
  const filterTabs = [
    `<button type="button" class="tab-btn ${selectedFeeder === 'todos' ? 'active' : ''}" data-action="filter-feeder" data-feeder="todos">Todos (${modelMeta.loads.length})</button>`,
    ...feeders.map((f) => {
      const cnt = modelMeta.loads.filter((l) => l.feeder === f.id).length;
      return `<button type="button" class="tab-btn ${selectedFeeder === f.id ? 'active' : ''}" data-action="filter-feeder" data-feeder="${esc(f.id)}">${esc(f.id)} (${cnt})</button>`;
    }),
  ].join('');

  const visibleLoads = selectedFeeder === 'todos'
    ? modelMeta.loads
    : modelMeta.loads.filter((l) => l.feeder === selectedFeeder);

  const loadRows = visibleLoads
    .map((l) => {
      const r = snapshot.loads[l.id];
      const isMotor = l.kind === 'motor';
      const val = isMotor ? r.x : r.u;
      const stateCls = !r.energized
        ? 'badge-off'
        : r.state === 'arranque'
        ? 'badge-warn'
        : r.state === 'marcha'
        ? 'badge-ok'
        : 'badge-off';
      const stateTxt = !r.energized ? 'Sin tensión' : LOAD_STATE_LABELS[r.state] ?? r.state;
      const rated = isMotor ? `${formatNumber(l.pn_kW, 1)} kW mec.` : `${formatNumber(l.pCon_kW, 0)} kW eléc.`;
      const startLabel = isMotor ? modelMeta.startMethods[l.start]?.name ?? l.start : `Modelo ${l.model}`;

      return `<tr>
        <td>
          <strong>${esc(l.id)}</strong><br/>
          <span class="text-xs muted">${esc(l.name)}</span>
        </td>
        <td class="text-xs">${esc(l.feeder)}<br/><span class="muted">${rated} · ${esc(startLabel)}</span></td>
        <td><span class="badge ${stateCls}">${esc(stateTxt)}</span></td>
        <td class="num">${formatNumber(r.p_kW, 2, { unit: 'kW', ndCode: r.nd?.p_kW })}</td>
        <td class="num">${formatNumber(r.q_kvar, 2, { unit: 'kvar', ndCode: r.nd?.q_kvar })}</td>
        <td class="num">${formatNumber(r.i_A, 1, { unit: 'A', ndCode: r.nd?.i_A })}</td>
        <td class="num">${r.eta !== null && r.eta !== undefined ? formatPercent(r.eta * 100, 1) : formatND(r.nd?.eta, { short: true })}</td>
        <td>
          <div class="flex-row">
            <input
              type="range"
              class="range-input"
              min="0"
              max="1"
              step="0.05"
              value="${val}"
              aria-label="Factor de carga de ${esc(l.id)}"
              data-action="load-factor"
              data-target="${esc(l.id)}"
              data-kind="${esc(l.kind)}"
            />
            <span class="num text-xs">${formatNumber(val, 2)}</span>
          </div>
        </td>
        <td>
          <div class="flex-row">
            <button type="button" class="btn btn-sm btn-ok" data-action="load-start" data-target="${esc(l.id)}" ${!r.energized || r.state !== 'apagado' ? 'disabled' : ''}>Arrancar</button>
            <button type="button" class="btn btn-sm btn-danger" data-action="load-stop" data-target="${esc(l.id)}" ${r.state === 'apagado' ? 'disabled' : ''}>Parar</button>
            <button type="button" class="btn btn-sm" data-action="load-auto" data-target="${esc(l.id)}" title="Devolver al perfil automático">Auto</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  const manualMode = bank.mode === 'manual';
  const stepBtns = Array.from({ length: modelMeta.bank.steps + 1 }, (_, n) => {
    const cls = bank.stepsOn === n ? 'active' : n > 0 && n <= bank.stepsOn ? 'on' : '';
    return `<button type="button" class="step-btn ${cls}" data-action="bank-steps" data-steps="${n}" ${manualMode ? '' : 'disabled'}>${n}</button>`;
  }).join('');

  const procAvailRows = Object.entries(prod.availability ?? {})
    .map(([id, a]) => {
      const procCfg = modelMeta.processes.find((p) => p.id === id);
      const pct = a.avail * 100;
      return `<tr>
        <td><strong>${esc(procCfg?.name ?? id)}</strong> ${a.critical ? '<span class="badge badge-info">Crítico</span>' : '<span class="badge badge-off">Apoyo</span>'}</td>
        <td class="num">${a.runningSteady} / ${a.total}</td>
        <td style="min-width:110px">
          <div class="bar-track"><div class="bar-fill ${pct < 50 && a.critical ? 'danger' : ''}" style="width:${clampBarWidth(pct)}%"></div></div>
        </td>
        <td class="num">${formatPercent(pct, 0)}</td>
      </tr>`;
    })
    .join('');

  return `
    <div class="view-header">
      <div>
        <h1>Procesos, cargas y compensación reactiva</h1>
        <p>Control individual de los ${modelMeta.loads.length} equipos de ${esc(plantName)}, producción solicitada y regulador del banco de condensadores BC1.</p>
      </div>
    </div>

    ${lastNotice ? `<div class="notice ${lastNotice.status === 'rechazado' ? 'notice-danger' : 'notice-info'} mb-2" role="status">${esc(lastNotice.message)}</div>` : ''}

    <div class="grid grid-2 mb-2">
      <!-- Panel de compensación reactiva -->
      <section class="card">
        <h2 class="card-title">
          <span>Banco de condensadores BC1 (${modelMeta.bank.steps} × ${modelMeta.bank.stepKvar} kvar · ${formatNumber(modelMeta.bank.vRated_V, 0)} V)</span>
          <span class="badge ${bank.mode === 'auto' ? 'badge-info' : 'badge-warn'}">${bank.mode === 'auto' ? 'Automático' : 'Manual'}</span>
        </h2>

        <div class="fp-compare">
          <div>
            <div class="text-xs muted">FP objetivo (${esc(bank.controllerMeter)})</div>
            <div class="num fw-600" style="font-size:15px">${formatNumber(bank.targetPf, 2)} ind.</div>
          </div>
          <div>
            <div class="text-xs muted">FP alcanzado PM-00</div>
            <div class="num fw-600" style="font-size:15px">${formatPF(pm00.pf, pm00.pfType, pm00.nd?.pf, 2)}</div>
          </div>
          <div>
            <div class="text-xs muted">FP alcanzado SUM-MT</div>
            <div class="num fw-600" style="font-size:15px">${formatPF(sumMt.pf, sumMt.pfType, sumMt.nd?.pf, 2)}</div>
          </div>
        </div>

        <div class="grid grid-2 mt-2 text-xs">
          <div>
            <div>Etapas efectivas: <strong class="num">${bank.stepsOn} / ${modelMeta.bank.steps}</strong></div>
            <div>Q efectiva: <strong class="num">${formatNumber(bank.q_kvar, 2, { unit: 'kvar', ndCode: bank.nd?.q_kvar })}</strong> (nom. ${formatNumber(bank.qNominalOn_kvar, 0, { unit: 'kvar' })})</div>
            <div>Q por etapa a V real: <strong class="num">${formatNumber(bank.qStepEffective_kvar, 2, { unit: 'kvar' })}</strong></div>
          </div>
          <div>
            <div>Punto de medida controlador:
              <select class="select" aria-label="Medidor del controlador del banco" data-action="bank-meter">
                <option value="PM-00" ${bank.controllerMeter === 'PM-00' ? 'selected' : ''}>PM-00 · Tablero General (BT)</option>
                <option value="SUM-MT" ${bank.controllerMeter === 'SUM-MT' ? 'selected' : ''}>SUM-MT · Suministro MT (calc.)</option>
              </select>
            </div>
            <div class="mt-1">Bloqueo reconexión: <strong class="num">${formatDuration(bank.lockoutRemaining_s)}</strong> · Permanencia: <strong class="num">${bank.dwellElapsed_s} s</strong></div>
          </div>
        </div>

        <div class="flex-row mt-2">
          <button type="button" class="btn btn-sm ${bank.mode === 'auto' ? 'btn-primary' : ''}" data-action="bank-mode" data-mode="auto">Modo automático</button>
          <button type="button" class="btn btn-sm ${bank.mode === 'manual' ? 'btn-primary' : ''}" data-action="bank-mode" data-mode="manual">Modo manual</button>
          <span class="text-xs muted">${manualMode ? `Seleccione etapas (0–${modelMeta.bank.steps}):` : 'Etapas reguladas automáticamente'}</span>
        </div>
        <div class="step-grid mt-1">${stepBtns}</div>
      </section>

      <!-- Panel de producción y disponibilidad de procesos -->
      <section class="card">
        <h2 class="card-title">
          <span>Producción y disponibilidad de procesos</span>
          <span class="text-xs muted">Capacidad: ${formatNumber(prod.capacity_per_h, 0, { unit: `${unit}/h` })}</span>
        </h2>
        <div class="flex-between text-sm">
          <span>Solicitada: <strong class="num">${formatNumber(prod.requested_per_h, 0, { unit: `${unit}/h` })}</strong></span>
          <span>Realizada: <strong class="num">${formatNumber(prod.actual_per_h, 0, { unit: `${unit}/h`, ndCode: prod.nd?.actual_per_h })}</strong></span>
          <span>Temp.: <strong class="num">${formatNumber(env?.temp_C, 1, { unit: '°C' })}</strong></span>
        </div>
        ${prod.limitedBy ? `<div class="notice notice-warn mt-1 text-xs">Producción limitada por: <strong>${esc(prod.limitedBy)}</strong></div>` : ''}

        <div class="flex-row mt-2">
          <label class="text-xs muted" for="prod-req-range">Ajustar solicitada:</label>
          <input id="prod-req-range" type="range" class="range-input" style="width:150px" min="0" max="${prod.capacity_per_h}" step="${prodStep}" value="${prod.requested_per_h}" data-action="prod-request" />
          <button type="button" class="btn btn-sm" data-action="prod-auto">Perfil automático</button>
        </div>

        <div class="table-wrap mt-2">
          <table class="data-table">
            <thead><tr><th>Proceso</th><th class="num">En marcha</th><th>Disponibilidad</th><th class="num">%</th></tr></thead>
            <tbody>${procAvailRows}</tbody>
          </table>
        </div>
      </section>
    </div>

    <!-- Tabla de equipos individuales -->
    <section class="card">
      <div class="flex-between mb-2">
        <h2 class="card-title" style="margin:0">Inventario de equipos (control manual u operación por perfil)</h2>
      </div>
      <div class="tabs">${filterTabs}</div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Equipo</th>
              <th>Alimentador / Arranque</th>
              <th>Estado</th>
              <th class="num">P</th>
              <th class="num">Q</th>
              <th class="num">I</th>
              <th class="num">η</th>
              <th>Factor x / u</th>
              <th>Maniobra</th>
            </tr>
          </thead>
          <tbody>${loadRows}</tbody>
        </table>
      </div>
    </section>
  `;
}
