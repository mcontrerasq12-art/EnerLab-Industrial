// EnerLab Industrial — controlador principal de la interfaz web (H3 + H4 + H5).
// Toda la lógica de ingeniería proviene del motor puro vía sim-bridge; la UI solo formatea, persiste y envía comandos.


import { compileModel, applyScenarioOverrides } from '../core/index.js';
import { DEFAULT_TARIFF, validateTariff } from '../core/tariff.js';
import {

  checkChallengeCapabilities,
  evaluateChallengeObjectives,
} from '../core/challenges.js';
import { PLANT_CATALOG, getPlantCatalogEntry } from '../format/labels.js';

import { createStorage } from '../storage/db.js';
import { buildExportFilename } from '../storage/export-csv.js';
import { shareScenario,  } from '../storage/export-json.js';
import { importScenarioText } from '../storage/import.js';
import { exportBundleCSV, exportBundleJSON, exportBundleXLSX } from '../storage/session.js';
import { createSimBridge } from './sim-bridge.js';
import {
  applyTheme,
  getGroupInfo,
  getSavedTheme,
  getSidebarCollapsed,

  saveGroupInfo,

  setSidebarCollapsed,
} from './theme.js';
import { updateView } from './update-view.js';
import { renderSidebar } from './sidebar.js';
import { renderTopbar } from './topbar.js';
import { renderHomeView } from './home.js';
import { renderDashboardView } from './dashboard.js';
import { renderOneLineView } from './one-line.js';
import { renderMetersView } from './meters.js';
import { renderProcessesView } from './processes.js';
import { renderEnergyView } from './energy.js';
import { renderHistoryView } from './history.js';
import { renderAlarmsView } from './alarms.js';
import { renderChallengesView } from './challenges.js';

import { renderFundamentalsView } from './fundamentals.js';
import { esc } from './ui-helpers.js';

const VALID_ROUTES = [
  'home',
  'dashboard',
  'one-line',
  'meters',
  'processes',
  'energy',
  'history',
  'alarms',
  'challenges',

  'fundamentals',
];

const PREDEFINED_CHALLENGE_FILES = [
  './data/scenarios/retos/lactea-compensacion.json',
  './data/scenarios/retos/cervecera-demanda.json',
  './data/scenarios/retos/cementera-arranques.json',
  './data/scenarios/retos/minera-restriccion.json',
  './data/scenarios/retos/textil-eficiencia.json',

];

const storage = createStorage();
const plantCfgCache = new Map();
const baseScenarioCache = new Map();
let challengesLoaded = false;

const appState = {
  route: 'home',
  theme: applyTheme(getSavedTheme()),
  sidebarCollapsed: getSidebarCollapsed(),
  mobileMenuOpen: false,
  groupInfo: getGroupInfo(),
  groupModalOpen: false,
  activePlantId: 'lactea',
  mode: 'libre', // 'libre' | 'guiado' | 'evaluacion'
  plantLoaded: false,
  plantLoading: false,
  loadError: null,
  scenario: null,
  tariff: { ...DEFAULT_TARIFF },
  defaultTariff: { ...DEFAULT_TARIFF },
  snapshot: null,
  summary: null,
  history: [],
  modelMeta: null,
  selectedAsset: 'Q-BT',
  selectedMeter: 'PM-00',
  selectedFeeder: 'todos',
  savedSessions: [],
  predefinedChallenges: [],

  challengeEvalState: {
    running: false,
    progress: 0,
    lastBundle: null,
  },

  historyState: {
    running: false,
    progress: 0,
    duration_s: 86400,
    logInterval_s: 60,
    viewMode: 'hourly',
    selectedMeter: 'PM-00',
    activeBundle: null,
    filters: { plant: 'todas', group: 'todos', scenario: 'todos' },
  },
  comparisonState: {
    running: false,
    progress: 0,
    duration_s: 86400,
    variant: 'auto-pm00',
    result: null,
  },
  lastNotice: null,
};

const shellEl = document.getElementById('app-shell');
const sidebarEl = document.getElementById('app-sidebar');
const topbarEl = document.getElementById('app-topbar');
const mainEl = document.getElementById('app-main');
const modalEl = document.getElementById('app-modal');
const liveEl = document.getElementById('app-live');

function setNotice(message, status = 'aplicado') {
  appState.lastNotice = { message, status };
  if (liveEl) liveEl.textContent = message;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function refreshSavedSessions() {
  try {
    appState.savedSessions = await storage.listSessions();
  } catch {
    appState.savedSessions = [];
  }
}



async function ensurePredefinedChallengesLoaded() {
  if (challengesLoaded) return;
  challengesLoaded = true;
  const loaded = [];
  await Promise.all(
    PREDEFINED_CHALLENGE_FILES.map(async (url) => {
      try {
        const res = await fetch(url);
        if (res.ok) loaded.push(await res.json());
      } catch {
        /* ignorar si falta */
      }
    })
  );
  // Orden estable por grupo de planta
  const order = new Map(PLANT_CATALOG.map((p, i) => [p.id, i]));
  loaded.sort((a, b) => (order.get(a.plantId) ?? 99) - (order.get(b.plantId) ?? 99));
  appState.predefinedChallenges = loaded;
}

async function fetchPlantAndBase(plantId) {
  if (!plantCfgCache.has(plantId)) {
    const res = await fetch(`./data/plants/${plantId}.json`);
    if (!res.ok) throw new Error(`No se pudo cargar la configuración de la planta "${plantId}".`);
    plantCfgCache.set(plantId, await res.json());
  }
  if (!baseScenarioCache.has(plantId)) {
    const res = await fetch(`./data/scenarios/base-${plantId}.json`);
    if (!res.ok) throw new Error(`No se pudo cargar el escenario base de "${plantId}".`);
    baseScenarioCache.set(plantId, await res.json());
  }
  return {
    plantCfg: plantCfgCache.get(plantId),
    baseScenario: baseScenarioCache.get(plantId),
  };
}

const bridge = createSimBridge({
  onSnapshot(payload) {
    appState.snapshot = payload.snapshot;
    appState.summary = payload.summary;
    appState.history = payload.history ?? appState.history;
    appState.modelMeta = payload.modelMeta ?? appState.modelMeta;
    if (payload.scenario) appState.scenario = payload.scenario;
    if (appState.challengeEvalState.lastBundle?.session?.resultKind === 'proyeccion' &&
        payload.summary.status === 'completada') {
      appState.challengeEvalState.lastBundle = null;
      setNotice('Periodo completado. Verifique el resultado efectivo.');
    }
    if (payload.lastCommandEvent) {
      invalidateEvaluation();
      setNotice(payload.lastCommandEvent.message, payload.lastCommandEvent.status);
    }
    render();
  },
  onBatchProgress(p) {
    if (appState.challengeEvalState.running) {
      appState.challengeEvalState.progress = p.fraction;
      if (appState.route === 'challenges') render();
    } else {
      appState.historyState.progress = p.fraction;
      if (appState.route === 'history') render();
    }
  },
  onCompareProgress(p) {
    appState.comparisonState.progress = p.fraction;
    if (appState.route === 'energy') render();
  },
  onError(message, errors) {
    appState.loadError = errors ? `${message}: ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}` : message;
    render();
  },
});

let revision = 0;
function invalidateEvaluation() {
  revision++;
  appState.challengeEvalState.lastBundle = null;
}
let contextRevision = 0;
function invalidateResults() {
  contextRevision++;
  invalidateEvaluation();
  appState.comparisonState.result = null;
}
async function loadPlant(plantId, { scenario = null, mode = 'libre' } = {}) {
  if (appState.plantLoading) return false;
  appState.plantLoading = true;
  appState.loadError = null;
  render();
  try {
    const [{ plantCfg, baseScenario }, tarRes] = await Promise.all([
      fetchPlantAndBase(plantId),
      appState.plantLoaded ? Promise.resolve(null) : fetch('./data/tariffs/tarifa-ejemplo.json'),
      ensurePredefinedChallengesLoaded(),
    ]);
    if (tarRes && tarRes.ok) {
      const tar = await tarRes.json();
      if (validateTariff(tar).ok) {
        appState.tariff = { ...DEFAULT_TARIFF, ...tar };
        appState.defaultTariff = { ...appState.tariff };
      }
    }
    const targetScenario = scenario ?? baseScenario;
    if (targetScenario.challenge) {
      const cap = checkChallengeCapabilities(targetScenario);
      if (!cap.ok) {
        setNotice(`Reto bloqueado (U03): requiere ${cap.unsupported.join(', ')} aún no modelado.`, 'rechazado');
        appState.plantLoading = false;
        render();
        return false;
      }
    }
    appState.tariff = { ...appState.defaultTariff, ...targetScenario.tariff };
    mainEl.replaceChildren(); // Nuevo escenario, descartar los campos del anterior.
    appState.activePlantId = plantId;
    appState.mode = mode;
    appState.scenario = targetScenario;
    appState.selectedAsset = 'Q-BT';
    appState.selectedMeter = 'PM-00';
    appState.selectedFeeder = 'todos';
    invalidateResults();
    appState.historyState.activeBundle = null;


    const ok = await bridge.init(plantCfg, targetScenario, 60);
    appState.plantLoaded = ok;

    await refreshSavedSessions();
    return ok;
  } catch (err) {
    appState.loadError = err?.message ?? `Error al cargar la planta "${plantId}".`;
    return false;
  } finally {
    appState.plantLoading = false;
    render();
  }
}

function navigate(route) {
  const next = VALID_ROUTES.includes(route) ? route : 'home';
  appState.route = next;
  appState.mobileMenuOpen = false;
  if (window.location.hash !== `#${next}`) {
    window.history.replaceState(null, '', `#${next}`);
  }
  if (next !== 'home' && !appState.plantLoaded) {
    loadPlant(appState.activePlantId, { mode: appState.mode });
  } else if (next === 'challenges' ) {
    ensurePredefinedChallengesLoaded().then(() => render());
  }
  render();
}

function renderGroupModal() {
  if (!appState.groupModalOpen) {
    modalEl.innerHTML = '';
    return;
  }
  const g = appState.groupInfo;
  if (modalEl.querySelector('#group-form')) return;
  const grouped = g.workMode === "grupal";
  modalEl.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="group-modal-title">
        <h2 id="group-modal-title" style="margin:0 0 8px; font-size:16px">Forma de trabajo</h2>
        <p class="text-xs muted mb-2">Puedes empezar sin identificarte. Esta preferencia se guarda solo en el navegador. El alias no se exporta.</p>
        <form id="group-form">
          <label class="text-xs">Modalidad
            <select class="select" style="width:100%" name="workMode">
              <option value="individual" ${!grouped ? 'selected' : ''}>Individual</option>
              <option value="grupal" ${grouped ? 'selected' : ''}>En equipo</option>
            </select>
          </label>
          <label class="text-xs" style="display:block;margin-top:12px">Alias personal o de equipo (opcional)
            <input name="alias" class="input" autocomplete="off" maxlength="32" style="width:100%" value="${esc(g.alias ?? '')}" placeholder="Usa un seudónimo" />
          </label>
          <div class="flex-row mt-3" style="justify-content:flex-end">
            <button type="button" class="btn btn-sm" data-action="close-group-modal">Cancelar</button>
            <button type="submit" class="btn btn-sm btn-primary">Guardar localmente</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function render() {
  shellEl.classList.toggle('home-mode', appState.route === 'home');
  shellEl.classList.toggle('sidebar-collapsed', appState.sidebarCollapsed);
  shellEl.classList.toggle('mobile-menu-open', appState.mobileMenuOpen);

  sidebarEl.innerHTML = renderSidebar({
    route: appState.route,
    activeAlarms: appState.summary?.alarms?.activeCount ?? 0,
    collapsed: appState.sidebarCollapsed,
  });

  updateView(topbarEl, renderTopbar({
    route: appState.route,
    snapshot: appState.snapshot,
    summary: appState.summary,
    theme: appState.theme,
    groupInfo: appState.groupInfo,
    modelMeta: appState.modelMeta,
    mode: appState.mode,
  }));

  if (appState.loadError) {
    mainEl.innerHTML = `<div class="notice notice-danger" role="alert"><strong>Error:</strong> ${esc(appState.loadError)}</div>`;
    renderGroupModal();
    return;
  }

  let html = '';
  if (appState.route === 'home') {
    html = renderHomeView({ groupInfo: appState.groupInfo, activePlantId: appState.plantLoaded ? appState.activePlantId : null });
  } else if (appState.route === 'dashboard') html = renderDashboardView(appState);
  else if (appState.route === 'one-line') html = renderOneLineView(appState);
  else if (appState.route === 'meters') html = renderMetersView(appState);
  else if (appState.route === 'processes') html = renderProcessesView(appState);
  else if (appState.route === 'energy') {
    html = renderEnergyView({
      summary: appState.summary,
      modelMeta: appState.modelMeta,
      tariff: appState.tariff,
      activeBundle: appState.historyState.activeBundle,
      comparisonState: appState.comparisonState,
      lastNotice: appState.lastNotice,
    });
  } else if (appState.route === 'history') {
    html = renderHistoryView({
      historyState: appState.historyState,
      savedSessions: appState.savedSessions,
      modelMeta: appState.modelMeta,
      groupInfo: appState.groupInfo,
      lastNotice: appState.lastNotice,
    });
  } else if (appState.route === 'alarms') html = renderAlarmsView(appState);
  else if (appState.route === 'challenges') {
    html = renderChallengesView({
      mode: appState.mode,
      scenario: appState.scenario,
      modelMeta: appState.modelMeta,
      summary: appState.summary,
      snapshot: appState.snapshot,
      tariff: appState.tariff,
      groupInfo: appState.groupInfo,
      predefinedChallenges: appState.predefinedChallenges,

      challengeEvalState: appState.challengeEvalState,
      lastNotice: appState.lastNotice,
    });

  } else if (appState.route === 'fundamentals') html = renderFundamentalsView();

  updateView(mainEl, html);
  renderGroupModal();
}


function resetSimulation(...args) {
  invalidateResults();
  appState.historyState.activeBundle = null;
  bridge.reset(...args);
}

function incompleteNotice(bundle) {
  const s = bundle?.session;
  setNotice(s ? `Simulación ${s.status}. Tiempo ejecutado ${s.executed_s} de ${s.duration_s} s. Sin calificación ni ahorro.`
    : 'Ejecución interrumpida o cancelada. Sin resultados.', 'rechazado');
}

async function runJob(task) {
  const states = [appState.challengeEvalState, appState.historyState, appState.comparisonState];
  if (states.some(s => s.running)) {
    setNotice('Ya hay una ejecución en curso.', 'rechazado');
    return render();
  }
  try {
    await task();
  } catch (error) {
    for (const state of states) state.running = false;
    setNotice(`No se completó la operación. ${error.message}`, 'rechazado');
    render();
  }
}

async function handleRunBatch() {
  const durEl = document.getElementById('batch-duration');
  const intEl = document.getElementById('batch-interval');
  const duration_s = Number(durEl?.value ?? appState.historyState.duration_s);
  const logInterval_s = Number(intEl?.value ?? appState.historyState.logInterval_s);
  appState.historyState.duration_s = duration_s;
  appState.historyState.logInterval_s = logInterval_s;
  appState.historyState.running = true;
  appState.historyState.progress = 0;
  setNotice(`Ejecutando simulación acelerada de ${(duration_s / 3600).toFixed(0)} h en ${appState.modelMeta?.name ?? appState.activePlantId}…`);
  render();

  const context = contextRevision;
  const bundle = await bridge.runBatch({
    scenario: appState.scenario,
    duration_s,
    logInterval_s,
    tariff: appState.tariff,
    workMode: appState.groupInfo.workMode,
    mode: appState.mode,
  });
  appState.historyState.running = false;
  appState.historyState.progress = 1;
  if (context !== contextRevision) return render();

  if (bundle?.session.status === 'completada') {
    await storage.saveSessionBundle(bundle.session, bundle);
    await refreshSavedSessions();
    appState.historyState.activeBundle = bundle;
    setNotice(
      `Periodo de ${(duration_s / 3600).toFixed(0)} h completado en ${Math.round(bundle.session.elapsedMs)} ms y guardado en IndexedDB (${bundle.session.workMode === 'grupal' ? 'en equipo' : 'individual'}).`
    );
  } else {
    incompleteNotice(bundle);
  }
  render();
}

async function handleEvaluateChallenge24h() {
  if (!appState.scenario?.challenge) return;
  appState.challengeEvalState.running = true;
  appState.challengeEvalState.progress = 0;
  appState.challengeEvalState.lastBundle = null;
  const initialRevision = revision;
  setNotice('Reproduciendo las maniobras registradas durante el periodo del reto…');
  render();

  const bundle = await bridge.runBatch({
    replay: true,
    logInterval_s: Math.max(60, appState.scenario.logInterval_s ?? 60),
    tariff: appState.tariff,
    workMode: appState.groupInfo.workMode,
    mode: appState.mode,
  });

  appState.challengeEvalState.running = false;
  appState.challengeEvalState.progress = 1;
  if (initialRevision !== revision || (bundle && !bundle.session.replay)) {
    setNotice('Verificación invalidada. Repita la evaluación con la sesión actual.', 'rechazado');
    return render();
  }

  if (bundle?.session.status === 'completada' && bundle.session.resultKind !== 'incompleta') {
    const projected = bundle.session.resultKind === 'proyeccion';
    const evalRes = evaluateChallengeObjectives(appState.scenario, {
      summary: projected ? bundle.session.summary : bundle.session.observed,
      tariff: appState.tariff,
      tariffCost: projected ? bundle.session.tariffCost : null,
      modeOverride: appState.mode,
    });
    if (projected) {
      // Las proyecciones se muestran aparte y nunca se guardan como logros.
      bundle.session.title = 'Proyección sin calificación · ' + bundle.session.title;
      bundle.session.projection = { met: evalRes.passedCount, total: evalRes.totalCount };
    } else bundle.session.challengeResult = { 
      passedCount: evalRes.passedCount,
      totalCount: evalRes.totalCount,
      passedAll: evalRes.passedAll,
    };
    await storage.saveSessionBundle(bundle.session, bundle);
    await refreshSavedSessions();
    if (revision !== initialRevision) return render();
    appState.challengeEvalState.lastBundle = bundle;
    setNotice(
      projected ? 'Proyección sin calificación. Complete el tiempo del reto y verifique su resultado efectivo.' :
      evalRes.passedAll
        ? `¡Reto superado! ${evalRes.passedCount}/${evalRes.totalCount} objetivos verificados y guardados en IndexedDB.`
        : `Verificación completada: ${evalRes.passedCount}/${evalRes.totalCount} objetivos cumplidos (guardado en IndexedDB).`,
      projected || evalRes.passedAll ? 'aplicado' : 'rechazado'
    );
  } else {
    incompleteNotice(bundle);
  }
  render();
}

async function handleRunCompare() {
  const durEl = document.getElementById('cmp-duration');
  const varEl = document.getElementById('cmp-variant');
  const duration_s = Number(durEl?.value ?? 86400);
  const variant = varEl?.value ?? 'auto-pm00';
  appState.comparisonState.duration_s = duration_s;
  appState.comparisonState.variant = variant;
  appState.comparisonState.result = null;
  const initialTariff = appState.tariff;
  const initialScenario = contextRevision;
  appState.comparisonState.running = true;
  appState.comparisonState.progress = 0;
  render();

  const res = await bridge.runCompare({
    scenario: appState.scenario,
    duration_s,
    variant,
    tariff: appState.tariff,
  });
  appState.comparisonState.running = false;
  appState.comparisonState.progress = 1;
  if (res && appState.tariff === initialTariff && contextRevision === initialScenario) {
    appState.comparisonState.result = res;
    setNotice(
      res.comparison.comparable
        ? 'Comparación completada: escenario comparable (P-8 verificado).'
        : 'Comparación completada: NO comparable según criterio P-8.'
    );
  } else {
    setNotice('Comparación cancelada, interrumpida o desactualizada. Sin ahorro.', 'rechazado');
  }
  render();
}

function findChallengeById(id) {
  return (
    appState.predefinedChallenges.find((c) => c.scenarioId === id) ??

    null
  );
}

function handleActionElement(el) {
  const nav = el.dataset.nav;
  if (nav) return navigate(nav);

  const selAsset = el.dataset.selectAsset;
  if (selAsset) { appState.selectedAsset = selAsset; return render(); }

  const action = el.dataset.action;
  if (!action) return;

  if (action === 'open-plant') {
    const pid = el.dataset.plant;
    const mode = el.dataset.mode ?? 'libre';
    fetchPlantAndBase(pid).then(({ baseScenario }) => {
      const interactiveSc = mode === 'libre' ? { ...baseScenario, profileMode: 'realista' } : baseScenario;
      loadPlant(pid, { scenario: interactiveSc, mode }).then((ok) => { if (ok) navigate('dashboard'); });
    });
    return;
  }

  if (action === 'toggle-profile-mode' && appState.scenario) {
    if (appState.scenario.challenge) return;
    const nextPm = appState.scenario.profileMode === 'realista' ? 'referencia' : 'realista';
    const nextSc = { ...appState.scenario, profileMode: nextPm };
    appState.scenario = nextSc;

    resetSimulation(appState.snapshot?.clock?.speed ?? 60, nextSc);
    setNotice(
      nextPm === 'realista'
        ? 'Perfil dinámico realista activado (transiciones progresivas en régimen normal; arranques y maniobras sin suavizar).'
        : 'Perfil de referencia H2 activado (compatible bit a bit con escenarios de regresión).'
    );
    return render();
  }

  if (action === 'open-plant-challenge') {
    const pid = el.dataset.plant;
    ensurePredefinedChallengesLoaded().then(() => {
      const ch = appState.predefinedChallenges.find((c) => c.plantId === pid && checkChallengeCapabilities(c).ok);
      loadPlant(pid, { scenario: ch ?? null, mode: ch ? 'guiado' : 'libre' }).then((ok) => {
        if (ok) navigate('challenges');
      });
    });
    return;
  }

  if (action === 'toggle-theme') {
    appState.theme = applyTheme(appState.theme === 'dark' ? 'light' : 'dark');
    return render();
  }
  if (action === 'toggle-sidebar') {
    if (window.innerWidth <= 767) appState.mobileMenuOpen = !appState.mobileMenuOpen;
    else { appState.sidebarCollapsed = !appState.sidebarCollapsed; setSidebarCollapsed(appState.sidebarCollapsed); }
    return render();
  }
  if (action === 'close-mobile-menu') { appState.mobileMenuOpen = false; return render(); }
  if (action === 'open-group-modal') { appState.groupModalOpen = true; return renderGroupModal(); }
  if (action === 'close-group-modal') { appState.groupModalOpen = false; return renderGroupModal(); }

  // Reloj virtual
  if (action === 'sim-pause') return bridge.pause();
  if (action === 'sim-resume') return bridge.resume();
  if (action === 'sim-step') return bridge.stepOnce();
  if (action === 'sim-reset') { appState.lastNotice = null; appState.challengeEvalState.lastBundle = null; return resetSimulation(appState.snapshot?.clock?.speed ?? 60); }

  // Analizadores / Procesos
  if (action === 'open-meter') { appState.selectedMeter = el.dataset.meter; return navigate('meters'); }
  if (action === 'select-meter') { appState.selectedMeter = el.dataset.meter; return render(); }
  if (action === 'filter-feeder') { appState.selectedFeeder = el.dataset.feeder; return render(); }

  // Banco, interruptores, red, cargas y alarmas
  if (action === 'bank-mode') return bridge.sendCommand({ type: 'bank.mode', target: 'BC1', params: { mode: el.dataset.mode } });
  if (action === 'bank-steps') return bridge.sendCommand({ type: 'bank.steps', target: 'BC1', params: { steps: Number(el.dataset.steps) } });
  if (action === 'breaker-open') return bridge.sendCommand({ type: 'breaker.open', target: el.dataset.target });
  if (action === 'breaker-close') return bridge.sendCommand({ type: 'breaker.close', target: el.dataset.target });
  if (action === 'breaker-reset') return bridge.sendCommand({ type: 'breaker.reset', target: el.dataset.target });

  if (action === 'load-start') return bridge.sendCommand({ type: 'load.start', target: el.dataset.target });
  if (action === 'load-stop') return bridge.sendCommand({ type: 'load.stop', target: el.dataset.target });
  if (action === 'load-auto') return bridge.sendCommand({ type: 'load.set', target: el.dataset.target, params: { releaseManual: true } });
  if (action === 'prod-auto') return bridge.sendCommand({ type: 'production.request', params: { rate_per_h: null } });
  if (action === 'alarm-ack') return bridge.sendCommand({ type: 'alarm.ack', target: Number(el.dataset.alarmId) });
  if (action === 'alarm-ack-all') return bridge.sendCommand({ type: 'alarm.ack', target: '*' });

  // Modos educativos y Retos (H5)
  if (action === 'set-mode') {
    const nextMode = el.dataset.mode;
    if ((nextMode === 'guiado' || nextMode === 'evaluacion') && !appState.scenario?.challenge) {
      const ch = appState.predefinedChallenges.find((c) => c.plantId === appState.activePlantId && checkChallengeCapabilities(c).ok);
      if (ch) {
        loadPlant(ch.plantId, { scenario: ch, mode: nextMode }).then(() => {
          setNotice(`Reto "${ch.title}" iniciado en modalidad ${nextMode}.`);
          render();
        });
        return;
      }
    }
    appState.mode = nextMode;
    setNotice(`Modalidad cambiada a ${nextMode}.`);
    return render();
  }

  if (action === 'activate-challenge') {
    const sc = findChallengeById(el.dataset.scenarioId);
    const mode = el.dataset.mode ?? 'guiado';
    if (!sc) return;
    const cap = checkChallengeCapabilities(sc);
    if (!cap.ok) {
      setNotice(`Reto bloqueado (U03): requiere ${cap.unsupported.join(', ')}.`, 'rechazado');
      return render();
    }
    loadPlant(sc.plantId, { scenario: sc, mode }).then((ok) => {
      if (ok) {
        setNotice(`Reto "${sc.title}" activado en modo ${mode === 'evaluacion' ? 'evaluación' : 'entrenamiento guiado'}.`);
        render();
      }
    });
    return;
  }

  if (action === 'exit-challenge') {
    loadPlant(appState.activePlantId, { mode: 'libre' }).then(() => {
      setNotice('Simulación libre restablecida con el escenario base de la planta.');
      render();
    });
    return;
  }

  if (action === 'evaluate-challenge-24h') return runJob(handleEvaluateChallenge24h);


  if (action === 'energy-use-live') {
    appState.historyState.activeBundle = null;
    setNotice('Evaluando tarifa sobre la sesión en vivo.');
    return render();
  }
  if (action === 'run-compare') return runJob(handleRunCompare);
  if (action === 'run-batch') return runJob(handleRunBatch);
  if (action === 'cancel-batch') { bridge.cancelBatch(); return; }
  if (action === 'history-view') { appState.historyState.viewMode = el.dataset.view; return render(); }

  if (action === 'load-session') {
    storage.loadSessionBundle(el.dataset.sessionId).catch(error => {
      setNotice(error.message, 'rechazado');
      render();
    }).then((b) => {
      if (b) {
        appState.historyState.activeBundle = b;
        setNotice(`Sesión "${b.session.title}" cargada desde IndexedDB.`);
        render();
      }
    });
    return;
  }
  if (action === 'delete-session') {
    const sid = el.dataset.sessionId;
    storage.deleteSession(sid).then(async () => {
      if (appState.historyState.activeBundle?.session?.sessionId === sid) appState.historyState.activeBundle = null;
      await refreshSavedSessions();
      setNotice('Sesión eliminada de IndexedDB.');
      render();
    });
    return;
  }

  if (action === 'export-csv' && appState.historyState.activeBundle) {
    const b = appState.historyState.activeBundle;
    const csv = exportBundleCSV(b, appState.historyState.viewMode);
    const fn = buildExportFilename(b.session.plantId, `${b.session.workMode ?? 'sesion'}_${appState.historyState.viewMode}`, 'csv');
    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), fn);
    setNotice(`CSV exportado: ${fn} (UTF-8 BOM, separador ";", coma decimal).`);
    return render();
  }
  if (action === 'export-xlsx' && appState.historyState.activeBundle) {
    const b = appState.historyState.activeBundle;
    const bytes = exportBundleXLSX(b, b.session.tariffCost);
    const fn = buildExportFilename(b.session.plantId, `${b.session.workMode ?? 'sesion'}_historico`, 'xlsx');
    triggerDownload(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fn);
    setNotice(`Libro XLSX exportado: ${fn} (celdas numéricas reales y hoja Metadatos).`);
    return render();
  }
  if (action === 'export-json' && appState.historyState.activeBundle) {
    const b = appState.historyState.activeBundle;
    const obj = exportBundleJSON(b, appState.historyState.viewMode);
    const fn = buildExportFilename(b.session.plantId, `${b.session.workMode ?? 'sesion'}_${appState.historyState.viewMode}`, 'json');
    triggerDownload(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), fn);
    setNotice(`JSON exportado: ${fn} (conforme a export.schema.json).`);
    return render();
  }
  if (action === 'export-scenario' && appState.scenario) {
    const obj = shareScenario(appState.scenario, appState.tariff);
    const fn = buildExportFilename(obj.plantId, `escenario_${obj.scenarioId}`, 'json');
    triggerDownload(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), fn);
    setNotice(`Escenario exportado: ${fn} (sin datos personales).`);
    return render();
  }
}

document.addEventListener('click', (ev) => {
  if (ev.target.classList?.contains('modal-backdrop')) {
    appState.groupModalOpen = false;
    return renderGroupModal();
  }
  const el = ev.target.closest('[data-action], [data-nav], [data-select-asset]');
  if (!el || el.disabled) return;
  if (el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  handleActionElement(el);
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && appState.groupModalOpen) { appState.groupModalOpen = false; return renderGroupModal(); }
  if (ev.key === 'Enter' || ev.key === ' ') {
    const hit = ev.target.closest('.scada-hit[data-select-asset], .scada-hit[data-action]');
    if (hit) { ev.preventDefault(); handleActionElement(hit); }
  }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  const action = el.dataset?.action;
  if (!action) return;
  if (action === 'sim-speed') bridge.setSpeed(Number(el.value));
  else if (action === 'switch-plant') {
    loadPlant(el.value, { mode: 'libre' }).then((ok) => {
      if (ok) setNotice(`Planta activa cambiada a ${getPlantCatalogEntry(el.value).name}.`);
    });

  } else if (action === 'bank-meter') {
    bridge.sendCommand({ type: 'bank.mode', target: 'BC1', params: { mode: appState.snapshot?.bank?.mode ?? 'auto', meter: el.value } });
  } else if (action === 'load-factor') {
    const val = Number(el.value);
    bridge.sendCommand({ type: 'load.set', target: el.dataset.target, params: el.dataset.kind === 'motor' ? { x: val } : { u: val } });
  } else if (action === 'prod-request') {
    bridge.sendCommand({ type: 'production.request', params: { rate_per_h: Number(el.value) } });
  } else if (action === 'history-meter') {
    appState.historyState.selectedMeter = el.value;
    render();
  } else if (action === 'filter-history-plant') {
    appState.historyState.filters.plant = el.value;
    render();
  } else if (action === 'filter-history-group') {
    appState.historyState.filters.group = el.value;
    render();
  } else if (action === 'filter-history-scenario') {
    appState.historyState.filters.scenario = el.value;
    render();
  } else if (action === 'import-scenario') {
    const file = el.files?.[0];
    if (!file) return;
    const text = await file.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* importScenarioText reportará el error */ }
    // Validar antes de sustituir la planta y perder la sesión en curso.
    let res;
    try {
      if (!PLANT_CATALOG.some(p => p.id === parsed?.plantId)) throw Error('Planta desconocida o archivo JSON incorrecto.');
      const { plantCfg } = await fetchPlantAndBase(parsed.plantId);
      res = importScenarioText(text, compileModel(plantCfg).model);
      if (res.ok) {
        const applied = applyScenarioOverrides(plantCfg, res.scenario);
        if (!applied.ok || !compileModel(applied.plantCfg).ok) throw Error('Parámetros de planta incompatibles.');
      }
    } catch (error) {
      res = {ok:false, errors:[{path:'$',message:error.message}]};
    }
    if (!res.ok) {
      setNotice(`Escenario rechazado: ${res.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`, 'rechazado');
    } else {
      const mode = res.scenario.challenge?.mode ?? 'libre';
      if (await loadPlant(res.scenario.plantId, { scenario:res.scenario, mode })) {
        setNotice(`Escenario "${res.scenario.title}" importado.`);
        if (res.scenario.challenge) navigate('challenges');
      }
    }
    el.value = '';
    render();
  }
});



document.addEventListener('submit', (ev) => {
  const id = ev.target.id;
  if (id === 'group-form') {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    appState.groupInfo = {
      workMode: fd.get('workMode') === 'grupal' ? 'grupal' : 'individual',
      alias: String(fd.get('alias') ?? '').trim().slice(0,32),
    };
    saveGroupInfo(appState.groupInfo);
    appState.groupModalOpen = false;
    return render();
  }


});

window.addEventListener('hashchange', () => {
  const h = window.location.hash.replace(/^#/, '');
  if (VALID_ROUTES.includes(h) && h !== appState.route) navigate(h);
});

const initialHash = window.location.hash.replace(/^#/, '');
navigate(VALID_ROUTES.includes(initialHash) ? initialHash : 'home');
