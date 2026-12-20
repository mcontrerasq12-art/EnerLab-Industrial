// EnerLab Industrial — vista de Históricos (24 h / 7 d / 30 d), IndexedDB separado por planta/grupo/escenario y exportación CSV/XLSX/JSON (H4 + H5).

import { formatNumber } from '../format/number.js';
import { formatDateTimeLima } from '../format/datetime.js';
import { PLANT_CATALOG, SIM_MODE_LABELS, getMeterLabel, getPlantCatalogEntry } from '../format/labels.js';
import { downsampleMinMax } from '../storage/aggregates.js';
import { renderLineChartSVG } from './charts.js';
import { clampBarWidth, esc } from './ui-helpers.js';

export function renderHistoryView({
  historyState,
  savedSessions = [],
  modelMeta = null,
  groupInfo = null,
  lastNotice = null,
}) {
  const hs = historyState;
  const bundle = hs.activeBundle;
  const running = Boolean(hs.running);
  const viewMode = hs.viewMode ?? 'hourly'; // 'daily' | 'hourly' | 'samples'
  const meterId = hs.selectedMeter ?? 'PM-00';
  const filters = hs.filters ?? { plant: 'todas', group: 'todos', scenario: 'todos' };

  const uniqueScenarios = [...new Set(savedSessions.map((s) => s.scenarioId ?? s.scenario?.scenarioId ?? 'personalizado'))];

  const filteredSessions = savedSessions.filter((s) => {
    const sPlant = s.plantId ?? 'lactea';
    const sGroup = String(s.workMode ?? (s.groupNumber ? 'grupal' : 'individual'));
    const sScen = s.scenarioId ?? s.scenario?.scenarioId ?? 'personalizado';
    if (filters.plant !== 'todas' && sPlant !== filters.plant) return false;
    if (filters.group !== 'todos' && sGroup !== String(filters.group) && String(s.groupNumber) !== String(filters.group)) return false;
    if (filters.scenario !== 'todos' && sScen !== filters.scenario) return false;
    return true;
  });

  const savedRows =
    filteredSessions.length === 0
      ? `<tr><td colspan="7" class="muted">No hay sesiones en IndexedDB que coincidan con el filtro seleccionado. Ejecute un periodo (24 h, 7 días o 30 días) para almacenarlo localmente.</td></tr>`
      : filteredSessions
          .map((s) => {
            const pm00 = s.summary?.energy?.meters?.['PM-00'];
            const isActive = bundle?.session?.sessionId === s.sessionId;
            const unit = s.productionUnit ?? s.summary?.production?.unit ?? 'L';
            const plantEntry = getPlantCatalogEntry(s.plantId);
            const work = s.workMode === 'grupal' ? 'En equipo' : s.groupNumber ? 'Grupo ' + s.groupNumber : 'Individual';
            const scenId = s.scenarioId ?? s.scenario?.scenarioId ?? 'personalizado';
            const modeLbl = SIM_MODE_LABELS[s.mode] ?? 'Simulación libre';
            return `<tr>
              <td>
                <strong>${esc(s.title)}</strong><br/>
                <span class="text-xs muted">Escenario: <code>${esc(scenId)}</code> · ${esc(modeLbl)} · Semilla ${s.seed} · ${formatNumber(s.elapsedMs, 0, { unit: 'ms' })}</span>
              </td>
              <td>
                <span class="badge badge-info">${esc(plantEntry.name)}</span>
                <span class="badge badge-off">${esc(work)}</span>
              </td>
              <td class="num">${formatNumber(s.duration_s / 3600, 0, { unit: 'h' })}</td>
              <td class="num">${formatNumber(pm00?.eP_kWh, 2, { unit: 'kWh' })}</td>
              <td class="num">${formatNumber(pm00?.maxDemand_kW, 2, { unit: 'kW', ndCode: pm00?.nd?.maxDemand_kW })}</td>
              <td class="num">${formatNumber(s.summary?.production?.actualTotal, 0, { unit })}</td>
              <td>
                <div class="flex-row">
                  <button type="button" class="btn btn-sm ${isActive ? 'btn-primary' : ''}" data-action="load-session" data-session-id="${esc(s.sessionId)}">${isActive ? 'Cargada' : 'Cargar'}</button>
                  <button type="button" class="btn btn-sm btn-danger" data-action="delete-session" data-session-id="${esc(s.sessionId)}">Eliminar</button>
                </div>
              </td>
            </tr>`;
          })
          .join('');

  let dataSection = `<div class="card mt-2"><p class="muted text-sm">Ejecute una simulación acelerada (24 h, 7 días o 30 días) o cargue una sesión guardada en IndexedDB para visualizar tendencias, tablas horarias/diarias y exportar en CSV, XLSX o JSON.</p></div>`;

  if (bundle) {
    const s = bundle.session;
    const unit = s.productionUnit ?? s.summary?.production?.unit ?? 'L';
    const rows = viewMode === 'daily' ? bundle.daily : viewMode === 'hourly' ? bundle.hourly : bundle.samples;
    const meterIds = ['PM-00', 'PM-01', 'PM-02', 'PM-03', 'PM-04', 'PM-05', 'PM-06', 'SUM-MT'];

    let chartPower = '';
    let chartProd = '';
    if (viewMode === 'samples') {
      const pts = downsampleMinMax(bundle.samples, (r) => r.meters?.[meterId]?.p ?? r.pPM00, 1200);
      chartPower = renderLineChartSVG({
        points: pts,
        series: [
          { label: `P ${getMeterLabel(meterId, modelMeta)}`, color: 'var(--accent)', getValue: (pt) => pt.meters?.[meterId]?.p ?? pt.pPM00, unit: 'kW', decimals: 2 },
          { label: `Q ${meterId}`, color: 'var(--warn)', getValue: (pt) => pt.meters?.[meterId]?.q ?? pt.qPM00, unit: 'kvar', decimals: 2 },
        ],
      });
      chartProd = renderLineChartSVG({
        points: pts,
        series: [
          { label: 'Producción realizada', color: 'var(--ok)', getValue: (pt) => pt.prodAct, unit: `${unit}/h`, decimals: 0 },
          { label: 'Tensión barra TG', color: 'var(--accent)', getValue: (pt) => pt.vTG, unit: 'V', decimals: 1 },
        ],
      });
    } else {
      const pts = rows.map((r) => ({ ...r, t_s: r.startEpoch_s - s.startEpoch_s, epoch_s: r.startEpoch_s }));
      chartPower = renderLineChartSVG({
        points: pts,
        series: [
          { label: 'Energía PM-00', color: 'var(--accent)', getValue: (pt) => pt.eP_PM00_kWh, unit: 'kWh', decimals: 2 },
          { label: 'Energía SUM-MT', color: 'var(--warn)', getValue: (pt) => pt.eP_SUMMT_kWh, unit: 'kWh', decimals: 2 },
        ],
      });
      chartProd = renderLineChartSVG({
        points: pts,
        series: [
          { label: 'Producción real', color: 'var(--ok)', getValue: (pt) => pt.prodActual, unit, decimals: 0 },
        ],
      });
    }

    const previewRows = rows.slice(0, 120);
    const tableHtml =
      viewMode === 'samples'
        ? `<table class="data-table">
            <thead><tr><th>Fecha / Hora virtual</th><th class="num">V TG</th><th class="num">P ${esc(meterId)}</th><th class="num">Q ${esc(meterId)}</th><th class="num">I ${esc(meterId)}</th><th class="num">FP ${esc(meterId)}</th><th class="num">BC1</th><th class="num">Prod.</th></tr></thead>
            <tbody>
              ${previewRows.map((r) => {
                const m = r.meters?.[meterId];
                return `<tr>
                  <td class="num text-xs">${formatDateTimeLima(r.epoch_s)}</td>
                  <td class="num">${formatNumber(r.vTG, 1, { unit: 'V' })}</td>
                  <td class="num">${formatNumber(m?.p ?? r.pPM00, 2, { unit: 'kW' })}</td>
                  <td class="num">${formatNumber(m?.q ?? r.qPM00, 2, { unit: 'kvar' })}</td>
                  <td class="num">${formatNumber(m?.i ?? r.iPM00, 1, { unit: 'A' })}</td>
                  <td class="num">${formatNumber(m?.pf ?? r.pfPM00, 2)}</td>
                  <td class="num">${r.steps}</td>
                  <td class="num">${formatNumber(r.prodAct, 0, { unit: `${unit}/h` })}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>`
        : `<table class="data-table">
            <thead><tr><th>Periodo (${viewMode === 'daily' ? 'Día' : 'Hora'})</th><th class="num">E_P PM-00</th><th class="num">E_P SUM-MT</th><th class="num">E_Q ind.</th><th class="num">P media / máx.</th><th class="num">V media TG</th><th class="num">Prod. real</th><th class="num">IDE</th></tr></thead>
            <tbody>
              ${previewRows.map((r) => `<tr>
                <td class="num text-xs">${esc(r.label)}</td>
                <td class="num">${formatNumber(r.eP_PM00_kWh, 2, { unit: 'kWh' })}</td>
                <td class="num">${formatNumber(r.eP_SUMMT_kWh, 2, { unit: 'kWh' })}</td>
                <td class="num">${formatNumber(r.eQind_PM00_kvarh, 2, { unit: 'kvarh' })}</td>
                <td class="num">${formatNumber(r.pAvg_kW, 2)} / ${formatNumber(r.pMax_kW, 2)} kW</td>
                <td class="num">${formatNumber(r.vAvg_V, 1, { unit: 'V' })}</td>
                <td class="num">${formatNumber(r.prodActual, 0, { unit })}</td>
                <td class="num">${formatNumber(r.ide_kWh_per_unit, 3, { unit: `kWh/${unit}`, ndCode: r.nd?.ide_kWh_per_unit })}</td>
              </tr>`).join('')}
            </tbody>
          </table>`;

    dataSection = `
      <section class="card mt-2">
        <div class="flex-between mb-2">
          <div>
            <h2 class="card-title" style="margin:0">${esc(s.title)}</h2>
            <p class="text-xs muted" style="margin:3px 0 0">
              Planta: <strong>${esc(s.plantName ?? s.plantId)}</strong> · <strong>${s.workMode === 'grupal' ? 'En equipo' : 'Individual'}</strong> · ${s.counts.samples} muestras · ${s.counts.hourly} horas · ${s.counts.daily} días · tiempo: <strong class="num">${formatNumber(s.elapsedMs, 0, { unit: 'ms' })}</strong> · datos personales excluidos.
            </p>
          </div>
          <div class="flex-row">
            <button type="button" class="btn btn-sm btn-primary" data-action="export-csv">Exportar CSV (;)</button>
            <button type="button" class="btn btn-sm btn-primary" data-action="export-xlsx">Exportar XLSX${bundle.samples.length > 15000 ? ' · Datos reducidos' : ''}</button>
            <span class="text-xs">Registro efectivo ${s.sampling?.min_s != null ? s.sampling.min_s + '–' + s.sampling.max_s + ' s' : 'N/D'}.
            ${bundle.samples.length > 15000 ? 'XLSX conserva una de cada ' + Math.ceil(bundle.samples.length / 15000) + ' muestras. Resúmenes completos.' : ''}</span>
            <button type="button" class="btn btn-sm" data-action="export-json">Exportar JSON</button>
          </div>
        </div>

        <div class="flex-between mb-2">
          <div class="tabs" style="margin:0">
            <button type="button" class="tab-btn ${viewMode === 'daily' ? 'active' : ''}" data-action="history-view" data-view="daily">Resumen diario (${bundle.daily.length})</button>
            <button type="button" class="tab-btn ${viewMode === 'hourly' ? 'active' : ''}" data-action="history-view" data-view="hourly">Resumen horario (${bundle.hourly.length})</button>
            <button type="button" class="tab-btn ${viewMode === 'samples' ? 'active' : ''}" data-action="history-view" data-view="samples">Muestras (${bundle.samples.length})</button>
          </div>
          ${viewMode === 'samples'
            ? `<select class="select" data-action="history-meter" aria-label="Medidor para gráfico de muestras">
                ${meterIds.map((id) => `<option value="${esc(id)}" ${id === meterId ? 'selected' : ''}>${esc(getMeterLabel(id, modelMeta))}</option>`).join('')}
              </select>`
            : ''}
        </div>

        <div class="grid grid-2 mb-2">
          <div>${chartPower}</div>
          <div>${chartProd}</div>
        </div>

        <div class="table-wrap">${tableHtml}</div>
        ${rows.length > 120 ? `<p class="text-xs muted mt-1">Mostrando las primeras 120 filas de ${rows.length}. CSV y JSON conservan todas las filas de la vista seleccionada.</p>` : ''}
      </section>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <h1>Históricos, almacenamiento IndexedDB y archivos</h1>
        <p>Simulación acelerada de hasta 30 días, separación por planta, modalidad y escenario, y exportación CSV, XLSX y JSON.</p>
      </div>
      <div class="flex-row">
        <button type="button" class="btn btn-sm" data-action="export-scenario">Exportar escenario JSON</button>
        <label class="btn btn-sm" style="cursor:pointer">
          Importar escenario JSON
          <input type="file" accept=".json,application/json" style="display:none" data-action="import-scenario" />
        </label>
      </div>
    </div>

    ${lastNotice ? `<div class="notice ${lastNotice.status === 'rechazado' ? 'notice-danger' : 'notice-info'} mb-2" role="status">${esc(lastNotice.message)}</div>` : ''}

    <!-- Generador acelerado de periodos -->
    <section class="card mb-2">
      <h2 class="card-title">
        <span>Simulación acelerada — ${esc(modelMeta?.name ?? 'Planta activa')} (${groupInfo?.workMode === 'grupal' ? 'En equipo' : 'Individual'})</span>
        <span class="badge badge-info">Motor puro en lotes</span>
      </h2>
      <div class="flex-row">
        <label class="text-xs">Horizonte:
          <select class="select" id="batch-duration" aria-label="Horizonte del periodo">
            <option value="86400" ${(hs.duration_s ?? 86400) === 86400 ? 'selected' : ''}>24 horas (1 día)</option>
            <option value="604800" ${hs.duration_s === 604800 ? 'selected' : ''}>7 días (168 h)</option>
            <option value="2592000" ${hs.duration_s === 2592000 ? 'selected' : ''}>30 días (720 h)</option>
          </select>
        </label>
        <label class="text-xs">Intervalo de registro:
          <select class="select" id="batch-interval" aria-label="Intervalo de registro">
            <option value="60" ${(hs.logInterval_s ?? 60) === 60 ? 'selected' : ''}>1 min (60 s · recomendado)</option>
            <option value="300" ${hs.logInterval_s === 300 ? 'selected' : ''}>5 min (300 s)</option>
            <option value="900" ${hs.logInterval_s === 900 ? 'selected' : ''}>15 min (900 s)</option>
            <option value="3600" ${hs.logInterval_s === 3600 ? 'selected' : ''}>1 hora (3 600 s)</option>
          </select>
        </label>
        <button type="button" class="btn btn-sm btn-primary" data-action="run-batch" ${running ? 'disabled' : ''}>
          ${running ? `Simulando (${Math.round((hs.progress ?? 0) * 100)} %)…` : 'Ejecutar y guardar en IndexedDB'}
        </button>
        ${running ? `<button type="button" class="btn btn-sm btn-danger" data-action="cancel-batch">Cancelar</button>` : ''}
      </div>
      ${running ? `<div class="bar-track mt-2"><div class="bar-fill" style="width:${clampBarWidth((hs.progress ?? 0) * 100)}%"></div></div>` : ''}
    </section>

    <!-- Sesiones guardadas en IndexedDB con separación por planta, modalidad y escenario -->
    <section class="card">
      <div class="flex-between mb-2">
        <h2 class="card-title" style="margin:0"><span>Sesiones guardadas localmente (IndexedDB)</span></h2>
        <span class="text-xs muted">${filteredSessions.length} de ${savedSessions.length} guardadas</span>
      </div>
      <div class="flex-row mb-2">
        <label class="text-xs">Planta:
          <select class="select" data-action="filter-history-plant" aria-label="Filtrar por planta">
            <option value="todas" ${filters.plant === 'todas' ? 'selected' : ''}>Todas las plantas</option>
            ${PLANT_CATALOG.map((p) => `<option value="${esc(p.id)}" ${filters.plant === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
        </label>
        <label class="text-xs">Modalidad
          <select class="select" data-action="filter-history-group" aria-label="Filtrar por modalidad">
            <option value="todos" ${filters.group === 'todos' ? 'selected' : ''}>Todas</option>
            <option value="individual" ${filters.group === 'individual' ? 'selected' : ''}>Individual</option>
            <option value="grupal" ${filters.group === 'grupal' ? 'selected' : ''}>En equipo</option>
          </select>
        </label>
        <label class="text-xs">Escenario:
          <select class="select" data-action="filter-history-scenario" aria-label="Filtrar por escenario">
            <option value="todos" ${filters.scenario === 'todos' ? 'selected' : ''}>Todos los escenarios</option>
            ${uniqueScenarios.map((sc) => `<option value="${esc(sc)}" ${filters.scenario === sc ? 'selected' : ''}>${esc(sc)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Sesión / Escenario</th><th>Planta / Modalidad</th><th class="num">Duración</th><th class="num">E_P PM-00</th><th class="num">D máx. 15 min</th><th class="num">Prod. real</th><th>Acciones</th></tr>
          </thead>
          <tbody>${savedRows}</tbody>
        </table>
      </div>
    </section>

    ${dataSection}
  `;
}
