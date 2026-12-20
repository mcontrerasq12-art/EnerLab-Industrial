// EnerLab Industrial — barra superior común (planta activa, grupo, modalidad, reloj virtual, estado, velocidad, pausa, alarmas y tema).

import { ALLOWED_SPEEDS } from '../core/clock.js';
import { formatDateTimeLima } from '../format/datetime.js';
import { formatNumber } from '../format/number.js';
import { APP_TITLE, SIM_MODE_LABELS } from '../format/labels.js';
import { esc } from './ui-helpers.js';

export function renderTopbar({ route, snapshot, summary, theme, groupInfo, modelMeta, mode = 'libre' }) {
  const inPlant = route !== 'home';
  const paused = Boolean(summary?.paused);
  const speed = snapshot?.clock?.speed ?? 60;
  const activeAlarms = summary?.alarms?.activeCount ?? 0;

  const simStatus = !snapshot
    ? { cls: 'badge-off', txt: 'Iniciando' }
    : !snapshot.converged
    ? { cls: 'badge-danger', txt: 'No convergente' }
    : paused
    ? { cls: 'badge-warn', txt: 'En pausa' }
    : { cls: 'badge-ok', txt: 'En marcha' };

  const speedOptions = ALLOWED_SPEEDS.map(
    (sp) => `<option value="${sp}" ${sp === speed ? 'selected' : ''}>×${sp === 1440 ? '1 440' : sp === 10080 ? '10 080' : sp}</option>`
  ).join('');

  const groupLabel = groupInfo?.workMode === 'grupal' ? 'En equipo' : 'Individual';
  const plantTitle = modelMeta?.name ?? 'Planta piloto láctea';
  const snTxt = modelMeta?.transformer ? `${formatNumber(modelMeta.transformer.sn_kVA, 0)} kVA` : '1 600 kVA';
  const vTxt = modelMeta ? `${formatNumber(modelMeta.vMT_V / 1000, 1)} / ${formatNumber(modelMeta.vBT_V / 1000, 2)} kV` : '22,9 / 0,38 kV';
  const modeCls = mode === 'evaluacion' ? 'badge-danger' : mode === 'guiado' ? 'badge-info' : 'badge-off';

  return `
    <div class="topbar-left">
      ${inPlant
        ? `<button type="button" class="btn btn-icon" data-action="toggle-sidebar" aria-label="Plegar o abrir menú lateral">☰</button>`
        : `<span class="brand-mark" aria-hidden="true">EL</span>`}
      <div>
        <div class="fw-600" style="font-size:13.5px">${inPlant ? esc(plantTitle) : esc(APP_TITLE)}</div>
        <div class="text-xs muted">${inPlant ? `${esc(groupLabel)} · ${snTxt} · ${vTxt}` : 'Electricidad Industrial TECSUP'}</div>
      </div>
    </div>

    ${inPlant && snapshot
      ? `<div class="topbar-center">
          <div class="clock-box" title="Tiempo simulado interno en zona fija -05:00 (America/Lima)">
            <div>
              <div class="clock-tag">Reloj virtual (-05:00)</div>
              <div class="clock-readout">${formatDateTimeLima(snapshot.epoch_s, { withDay: true })}</div>
            </div>
            <span class="badge ${simStatus.cls}">${simStatus.txt}</span>
          </div>

          <button type="button" class="btn btn-sm ${paused ? 'btn-ok' : 'btn-warn'}" data-action="${paused ? 'sim-resume' : 'sim-pause'}">
            ${paused ? '▶ Reanudar' : '❚❚ Pausar'}
          </button>
          <button type="button" class="btn btn-sm" data-action="sim-step" title="Avanzar un paso eléctrico">Paso +1</button>
          <label class="sr-only" for="sim-speed-select">Velocidad de simulación</label>
          <select id="sim-speed-select" class="select" data-action="sim-speed" aria-label="Velocidad de simulación">${speedOptions}</select>
          <button type="button" class="btn btn-sm" data-action="sim-reset" title="Reiniciar escenario actual desde t = 0">Reiniciar</button>
        </div>`
      : ''}

    <div class="topbar-right">
      ${inPlant
        ? `<button type="button" class="badge ${modeCls}" style="cursor:pointer" data-nav="challenges" title="Cambiar modalidad o reto">${esc(SIM_MODE_LABELS[mode] ?? mode)}</button>
           <button type="button" class="btn btn-sm ${activeAlarms > 0 ? 'btn-danger' : ''}" data-nav="alarms" aria-label="Ver alarmas activas">
            Alarmas: <strong>${activeAlarms}</strong>
          </button>`
        : ''}
      <button type="button" class="btn btn-sm" data-action="open-group-modal" title="Forma de trabajo">${esc(groupLabel)}</button>
      <button type="button" class="btn btn-sm" data-action="toggle-theme" aria-label="Cambiar tema visual">
        ${theme === 'dark' ? '☀ Tema claro' : '☾ Tema oscuro'}
      </button>
    </div>
  `;
}
