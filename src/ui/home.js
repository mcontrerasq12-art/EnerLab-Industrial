// EnerLab Industrial — vista de inicio con las cinco plantas industriales habilitadas (ESP §2, §5, H5).

import { APP_SUBTITLE, APP_TITLE, PLANT_CATALOG } from '../format/labels.js';
import { esc } from './ui-helpers.js';

export function renderHomeView({ groupInfo, activePlantId = null }) {
  const groupText = groupInfo?.workMode === 'grupal' ? 'En equipo' : 'Individual';

  const cards = PLANT_CATALOG.map((p) => {
    const enabled = p.status === 'habilitada';
    const isActive = activePlantId === p.id;
    const pill = enabled
      ? `<span class="badge badge-ok plant-status-pill">${isActive ? 'Activa' : 'Habilitada'}</span>`
      : `<span class="badge badge-off plant-status-pill">En desarrollo</span>`;
    const btn = enabled
      ? `<div class="flex-row" style="width:100%">
          <button type="button" class="btn btn-primary" style="flex:1" data-action="open-plant" data-plant="${esc(p.id)}" data-mode="libre">Abrir ${esc(p.name)}</button>
          <button type="button" class="btn btn-sm" data-action="open-plant-challenge" data-plant="${esc(p.id)}" title="Abrir reto predefinido de esta planta">Abrir reto</button>
        </div>`
      : `<button type="button" class="btn" style="width:100%" disabled aria-disabled="true">En desarrollo</button>`;

    return `<article class="plant-card ${enabled ? 'enabled' : 'disabled'}" aria-label="${esc(p.name)}">
      <div class="plant-thumb">
        <img src="${esc(p.image)}" alt="${esc(p.alt)}" loading="lazy" />
        ${pill}
      </div>
      <div class="plant-body">
        <div class="flex-between">
          <h2>${esc(p.name)}</h2>
        </div>
        <ul class="plant-specs">
          <li><strong>Transformador:</strong> ${esc(p.transformer)}</li>
          <li><strong>Demanda orientativa:</strong> ${esc(p.demandRange)}</li>
          <li><strong>Procesos:</strong> ${esc(p.processes)}</li>
          <li><strong>Enfoque didáctico:</strong> ${esc(p.challenge)}</li>
        </ul>
        <div class="plant-footer">${btn}</div>
      </div>
    </article>`;
  }).join('');

  return `
    <section class="home-hero">
      <div class="flex-between">
        <div>
          <h1>${esc(APP_TITLE)} <span class="badge badge-info">Edición estudiante</span></h1>
          <p class="muted" style="margin:0">${esc(APP_SUBTITLE)} · Entorno educativo SCADA + EMS para supervisión, maniobra y gestión energética industrial.</p>
        </div>
        <div class="flex-row">
          <span class="badge badge-info">${groupText}${groupInfo?.alias ? ' · ' + esc(groupInfo.alias) : ''}</span>
          <button type="button" class="btn btn-sm" data-action="open-group-modal">Forma de trabajo</button>

        </div>
      </div>
      <div class="notice notice-info mt-2">
        <span>Las <strong>cinco plantas industriales</strong> están habilitadas sobre el motor eléctrico y temporal validado (v1.0.0), con inventarios, tensiones nominales, perfiles dinámicos y retos independientes. Todos los parámetros son <strong>ficticios y didácticos</strong>, sin atribución a empresas reales.</span>
      </div>
    </section>

    <section aria-label="Catálogo de plantas industriales">
      <div class="grid grid-plants">${cards}</div>
    </section>

    <footer class="mt-3 text-xs muted">
      Imágenes originales de EnerLab Industrial · Uso educativo. Las preferencias y los históricos se guardan en este navegador.
    </footer>
  `;
}
