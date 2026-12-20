// EnerLab Industrial — vista de Retos energéticos y modalidades educativas: Libre, Guiado y Evaluación (H5, U03, I-26).
// Evalúa objetivos verificables exclusivamente con resultados del motor (src/core/challenges.js).

import { checkChallengeCapabilities, evaluateChallengeObjectives } from '../core/challenges.js';
import { formatNumber } from '../format/number.js';
import { PLANT_CATALOG, SIM_MODE_LABELS, getPlantCatalogEntry } from '../format/labels.js';
import { clampBarWidth, esc } from './ui-helpers.js';

function formatOp(op, target, maxValue, decimals, unit) {
  const u = unit ? ` ${unit}` : '';
  if (op === 'between') return `${formatNumber(target, decimals)}–${formatNumber(maxValue, decimals)}${u}`;
  const sym = op === '<=' ? '≤' : op === '>=' ? '≥' : '=';
  return `${sym} ${formatNumber(target, decimals)}${u}`;
}

export function renderChallengesView({
  mode = 'libre',
  scenario,
  modelMeta,
  summary,
  snapshot,
  tariff,
  groupInfo,
  predefinedChallenges = [],

  challengeEvalState = {},
  lastNotice = null,
}) {
  const activePlantId = modelMeta?.plantId ?? 'lactea';
  const activePlant = getPlantCatalogEntry(activePlantId);
  const running = Boolean(challengeEvalState?.running);
  const evalBundle = challengeEvalState?.lastBundle ?? null;
  const projected = evalBundle?.session.resultKind === 'proyeccion';
  const reachedEnd = summary?.status === 'completada';
  const evalSource = projected ? evalBundle.session.summary : summary;
  const actual = scenario?.challenge ? evaluateChallengeObjectives(scenario, {
    summary, tariff, snapshot, modeOverride:mode,
  }) : null;
  const evalResult = scenario?.challenge
    ? evaluateChallengeObjectives(scenario, {
        summary: evalSource,
        tariff,
        tariffCost: projected ? evalBundle.session.tariffCost : null,
        snapshot,
        modeOverride: mode,
      })
    : null;

  const allChallenges = [
    ...predefinedChallenges.map((c) => ({ ...c, _source: 'predefinido' })),

  ];

  const challengeRows = allChallenges
    .map((sc) => {
      const cap = checkChallengeCapabilities(sc);
      const pEntry = getPlantCatalogEntry(sc.plantId);
      const isActive = scenario?.scenarioId === sc.scenarioId;
      const badge = !cap.ok
        ? `<span class="badge badge-danger">Bloqueado (U03)</span>`
        : isActive
        ? `<span class="badge badge-ok">Activo</span>`

        : `<span class="badge badge-info">Predefinido</span>`;

      return `<tr>
        <td>
          <strong>${esc(sc.title)}</strong><br/>
          <span class="text-xs muted">${esc(sc.description ?? '')}</span>
          ${!cap.ok ? `<div class="text-xs" style="color:var(--danger); margin-top:3px">No disponible: exige <code>${esc(cap.unsupported.join(', '))}</code> (reservado para V1.x).</div>` : ''}
        </td>
        <td><span class="badge badge-off">${esc(pEntry.name)}</span></td>
        <td class="num">${sc.challenge?.objectives?.length ?? 0}</td>
        <td>${badge}</td>
        <td>
          <div class="flex-row">
            <button type="button" class="btn btn-sm btn-primary" data-action="activate-challenge" data-scenario-id="${esc(sc.scenarioId)}" data-mode="guiado" ${!cap.ok ? 'disabled' : ''}>Guiado</button>
            <button type="button" class="btn btn-sm btn-warn" data-action="activate-challenge" data-scenario-id="${esc(sc.scenarioId)}" data-mode="evaluacion" ${!cap.ok ? 'disabled' : ''}>Evaluación</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');

  let scorecardHtml = `
    <div class="card mt-2">
      <h2 class="card-title"><span>Modalidad actual: ${esc(SIM_MODE_LABELS[mode] ?? mode)}</span><span class="badge badge-off">Sin reto activo</span></h2>
      <p class="text-sm muted">Actualmente se encuentra en <strong>simulación libre</strong> sobre <strong>${esc(activePlant.name)}</strong>. Seleccione un reto predefinido o personalizado abajo para practicar en <em>Entrenamiento guiado</em> o rendir en <em>Modo evaluación</em>.</p>
    </div>
  `;

  if (scenario?.challenge && evalResult) {
    const objRows = evalResult.results
      .map((r,i) => `<tr>
        <td><strong>${esc(r.label)}</strong></td>
        <td class="num">${formatOp(r.operator, r.target, r.maxValue, r.decimals, r.unit)}</td>
        <td class="num fw-600">${actual.results[i].actual == null ? 'Sin determinar' : formatNumber(actual.results[i].actual, r.decimals, {unit:r.unit})}</td>
        ${projected ? `<td class="num">${r.actual == null ? 'Sin determinar' : formatNumber(r.actual, r.decimals, {unit:r.unit})}</td>` : ''}
        <td><span class="badge ${!evalBundle || projected ? 'badge-off' : r.passed ? 'badge-ok' : 'badge-danger'}">${!evalBundle || projected ? 'Sin calificación' : r.passed ? 'Cumplido' : 'Pendiente'}</span></td>
      </tr>`)
      .join('');

    scorecardHtml = `
      <section class="card mt-2">
        <div class="flex-between mb-2">
          <div>
            <h2 class="card-title" style="margin:0">${esc(scenario.title)}</h2>
            <p class="text-xs muted" style="margin:3px 0 0">
              Planta: <strong>${esc(activePlant.name)}</strong> · <strong>${groupInfo?.workMode === 'grupal' ? 'En equipo' : 'Individual'}</strong> ·
              Modalidad: <strong>${esc(SIM_MODE_LABELS[mode])}</strong> ·
              Tiempo alcanzado <strong>${formatNumber(summary?.t_s ?? 0,0)} / ${formatNumber(scenario.duration_s,0)} s</strong>
              ${projected ? `· Proyección desde ${formatNumber(evalBundle.session.observed.t_s,0)} s, sin nuevas maniobras` : ''}
            </p>
          </div>
          <div class="flex-row">
            <span class="badge ${evalBundle && !projected && evalResult.passedAll ? 'badge-ok' : 'badge-warn'}">${projected ? `Proyección · ${evalResult.passedCount} / ${evalResult.totalCount} objetivos · sin calificación` : evalBundle ? `Resultado efectivo · ${evalResult.passedCount} / ${evalResult.totalCount} objetivos` : 'Sin calificación'}</span>
            <button type="button" class="btn btn-sm btn-primary" data-action="evaluate-challenge-24h" ${running ? 'disabled' : ''}>
              ${running ? `Verificando (${Math.round((challengeEvalState?.progress ?? 0) * 100)} %)…` : reachedEnd ? 'Verificar resultado efectivo' : 'Proyectar al final del reto'}
            </button>
          </div>
        </div>

        <p class="text-xs muted">La proyección completa automáticamente el horizonte. Solo se califica el periodo alcanzado en tu sesión. La evaluación local puede manipularse y no equivale a un examen seguro.</p>
        ${running ? `<div class="bar-track mb-2"><div class="bar-fill" style="width:${clampBarWidth((challengeEvalState?.progress ?? 0) * 100)}%"></div></div>` : ''}

        ${mode === 'evaluacion'
          ? `<div class="notice notice-warn mb-2 text-xs">
              <div><strong>Modo evaluación activo:</strong> la evaluación local no es segura contra manipulación. Los cálculos se ejecutan en este navegador.</div>
            </div>`
          : ''}



        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Objetivo verificable</th><th class="num">Meta</th><th class="num">Alcanzado en sesión</th>${projected ? '<th class="num">Proyección al cierre</th>' : ''}<th>Estado</th></tr>
            </thead>
            <tbody>${objRows}</tbody>
          </table>
        </div>

        <div class="flex-row mt-2">
          <button type="button" class="btn btn-sm" data-nav="one-line">Ir al Unifilar</button>
          <button type="button" class="btn btn-sm" data-nav="processes">Ir a Procesos y banco</button>
          <button type="button" class="btn btn-sm" data-nav="energy">Ir a Energía y costos</button>
          <button type="button" class="btn btn-sm" data-action="exit-challenge">Volver a simulación libre</button>
        </div>
      </section>
    `;
  }

  return `
    <div class="view-header">
      <div>
        <h1>Retos energéticos y modalidades educativas</h1>
        <p>Alterne entre simulación libre, entrenamiento guiado y evaluación, con objetivos verificables por el motor.</p>
      </div>
      <div class="flex-row">
        <button type="button" class="btn btn-sm ${mode === 'libre' ? 'btn-primary' : ''}" data-action="set-mode" data-mode="libre">Simulación libre</button>
        <button type="button" class="btn btn-sm ${mode === 'guiado' ? 'btn-primary' : ''}" data-action="set-mode" data-mode="guiado">Entrenamiento guiado</button>
        <button type="button" class="btn btn-sm ${mode === 'evaluacion' ? 'btn-warn' : ''}" data-action="set-mode" data-mode="evaluacion">Modo evaluación</button>
      </div>
    </div>

    ${lastNotice ? `<div class="notice ${lastNotice.status === 'rechazado' ? 'notice-danger' : 'notice-info'} mb-2" role="status">${esc(lastNotice.message)}</div>` : ''}

    ${scorecardHtml}

    <section class="card mt-2">
      <div class="flex-between mb-2">
        <h2 class="card-title" style="margin:0"><span>Catálogo de retos (5 plantas)</span></h2>

      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Reto y enfoque</th><th>Planta</th><th class="num">Objetivos</th><th>Estado</th><th>Iniciar modalidad</th></tr>
          </thead>
          <tbody>${challengeRows}</tbody>
        </table>
      </div>
    </section>


  `;
}
