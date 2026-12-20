// EnerLab Industrial — validación de configuración de planta y de estado de mando.
// Módulo puro. Nunca ejecuta contenido de los JSON; solo inspecciona tipos y valores.
// Devuelve listas de errores { path, message } en español; no lanza excepciones.

import { SUPPORTED_PLANT_SCHEMA_MAJOR, SUPPORTED_SCENARIO_SCHEMA_MAJOR, CAPABILITIES } from './version.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;

function makeCollector() {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const warn = (path, message) => warnings.push({ path, message });
  /** Número en rango; opts: { min, max, exMin, exMax, int, optional, nullable } */
  const num = (obj, key, path, opts = {}) => {
    const v = obj?.[key];
    const p = `${path}.${key}`;
    if (v === undefined) {
      if (!opts.optional) err(p, 'campo obligatorio ausente');
      return;
    }
    if (v === null) {
      if (!opts.nullable) err(p, 'no puede ser null');
      return;
    }
    if (!isNum(v)) return err(p, 'debe ser un número finito');
    if (opts.int && !Number.isInteger(v)) err(p, 'debe ser entero');
    if (opts.min !== undefined && v < opts.min) err(p, `debe ser ≥ ${opts.min}`);
    if (opts.max !== undefined && v > opts.max) err(p, `debe ser ≤ ${opts.max}`);
    if (opts.exMin !== undefined && v <= opts.exMin) err(p, `debe ser > ${opts.exMin}`);
    if (opts.exMax !== undefined && v >= opts.exMax) err(p, `debe ser < ${opts.exMax}`);
  };
  const str = (obj, key, path, opts = {}) => {
    const v = obj?.[key];
    if (v === undefined && opts.optional) return;
    if (!isStr(v)) err(`${path}.${key}`, 'debe ser un texto no vacío');
    else if (opts.enum && !opts.enum.includes(v)) err(`${path}.${key}`, `valor no permitido: "${v}" (permitidos: ${opts.enum.join(', ')})`);
  };
  return { errors, warnings, err, warn, num, str };
}

function uniqueIds(list, path, col, registry) {
  const seen = new Set();
  (list || []).forEach((item, i) => {
    const id = item?.id;
    if (!isStr(id)) return col.err(`${path}[${i}].id`, 'ID obligatorio');
    if (seen.has(id)) col.err(`${path}[${i}].id`, `ID duplicado: "${id}"`);
    if (registry.has(id)) col.err(`${path}[${i}].id`, `ID "${id}" ya usado por otro elemento`);
    seen.add(id);
    registry.add(id);
  });
  return seen;
}

/** Valida una configuración de planta. @returns {{ok:boolean, errors:Array, warnings:Array}} */
export function validatePlant(cfg) {
  const col = makeCollector();
  const { err, warn, num, str } = col;
  if (!isObj(cfg)) {
    err('$', 'la configuración debe ser un objeto JSON');
    return { ok: false, errors: col.errors, warnings: col.warnings };
  }
  str(cfg, 'schemaVersion', '$');
  if (isStr(cfg.schemaVersion) && Number(cfg.schemaVersion.split('.')[0]) !== SUPPORTED_PLANT_SCHEMA_MAJOR)
    err('$.schemaVersion', `versión de esquema no soportada: ${cfg.schemaVersion}`);
  str(cfg, 'plantId', '$');
  str(cfg, 'configVersion', '$');
  str(cfg, 'name', '$');
  str(cfg, 'status', '$', { enum: ['habilitada', 'en-desarrollo'] });
  if (cfg.fictitious !== true) err('$.fictitious', 'debe ser true: no se admiten datos atribuidos a empresas reales');

  // Red
  if (!isObj(cfg.grid)) err('$.grid', 'objeto obligatorio');
  else {
    if (![50, 60].includes(cfg.grid.f_Hz)) err('$.grid.f_Hz', 'debe ser 50 o 60');
    num(cfg.grid, 'vPrimary_kV', '$.grid', { exMin: 0 });
    str(cfg.grid, 'model', '$.grid', { enum: ['rigida', 'thevenin'] });
    if (cfg.grid.model === 'thevenin') {
      num(cfg.grid.thevenin, 'scc_MVA', '$.grid.thevenin', { exMin: 0 });
      num(cfg.grid.thevenin, 'xr', '$.grid.thevenin', { exMin: 0 });
    }
  }

  // Transformador
  const t = cfg.transformer;
  if (!isObj(t)) err('$.transformer', 'objeto obligatorio');
  else {
    str(t, 'id', '$.transformer');
    str(t, 'branch', '$.transformer');
    num(t, 'sn_kVA', '$.transformer', { exMin: 0 });
    num(t, 'v1_kV', '$.transformer', { exMin: 0 });
    num(t, 'v2_V', '$.transformer', { exMin: 0 });
    num(t, 'uk_pct', '$.transformer', { exMin: 0, max: 20 });
    num(t, 'r_pct', '$.transformer', { min: 0 });
    if (isNum(t.uk_pct) && isNum(t.r_pct) && t.r_pct >= t.uk_pct) err('$.transformer.r_pct', 'debe ser menor que uk_pct');
    num(t, 'pNoLoad_kW', '$.transformer', { min: 0 });
    num(t, 'qMagnetizing_kvar', '$.transformer', { min: 0, optional: true });
    num(t, 'tap_pct', '$.transformer', { min: -10, max: 10, optional: true });
    if (isNum(t.v1_kV) && isNum(cfg.grid?.vPrimary_kV) && Math.abs(t.v1_kV - cfg.grid.vPrimary_kV) > 1e-9)
      warn('$.transformer.v1_kV', 'difiere de la tensión primaria de la red');
  }

  const registry = new Set();
  const net = cfg.network;
  if (!isObj(net) || !Array.isArray(net.nodes) || !Array.isArray(net.branches)) {
    err('$.network', 'debe contener los arreglos nodes y branches');
    return { ok: false, errors: col.errors, warnings: col.warnings };
  }
  const nodeIds = uniqueIds(net.nodes, '$.network.nodes', col, registry);
  net.nodes.forEach((n, i) => str(n, 'side', `$.network.nodes[${i}]`, { enum: ['MT', 'BT'] }));
  const breakerIds = uniqueIds(cfg.breakers, '$.breakers', col, registry);
  (cfg.breakers || []).forEach((b, i) => str(b, 'normal', `$.breakers[${i}]`, { enum: ['cerrado', 'abierto'] }));
  const branchIds = uniqueIds(net.branches, '$.network.branches', col, registry);

  // Ramas y topología radial
  const parentOf = new Map();
  const usedBreakers = new Set();
  net.branches.forEach((b, i) => {
    const p = `$.network.branches[${i}]`;
    str(b, 'kind', p, { enum: ['red', 'enlace', 'transformador', 'alimentador'] });
    if (!nodeIds.has(b.from)) err(`${p}.from`, `nodo inexistente: "${b.from}"`);
    if (!nodeIds.has(b.to)) err(`${p}.to`, `nodo inexistente: "${b.to}"`);
    if (b.from === b.to) err(p, 'una rama no puede conectar un nodo consigo mismo');
    if (parentOf.has(b.to)) err(`${p}.to`, `el nodo "${b.to}" tiene más de una alimentación (la red debe ser radial)`);
    parentOf.set(b.to, b.from);
    if (b.breaker !== undefined) {
      if (!breakerIds.has(b.breaker)) err(`${p}.breaker`, `interruptor inexistente: "${b.breaker}"`);
      if (usedBreakers.has(b.breaker)) err(`${p}.breaker`, `interruptor "${b.breaker}" asignado a más de un elemento`);
      usedBreakers.add(b.breaker);
    }
    if (b.kind === 'alimentador') {
      num(b, 'r_ohm', p, { min: 0 });
      num(b, 'x_ohm', p, { min: 0 });
      num(b, 'iMax_A', p, { exMin: 0 });
    }
  });
  const roots = [...nodeIds].filter((id) => !parentOf.has(id));
  if (roots.length !== 1) err('$.network', `debe existir exactamente un nodo raíz (encontrados: ${roots.join(', ') || 'ninguno'})`);
  else {
    // Detección de ciclos / nodos no alcanzables desde la raíz
    for (const id of nodeIds) {
      let cur = id;
      const seen = new Set();
      while (parentOf.has(cur)) {
        if (seen.has(cur)) {
          err('$.network', `ciclo detectado en el nodo "${id}"`);
          break;
        }
        seen.add(cur);
        cur = parentOf.get(cur);
      }
    }
    const rootBranch = net.branches.find((b) => b.from === roots[0]);
    if (!rootBranch || rootBranch.kind !== 'red') warn('$.network', 'se espera que la rama que sale de la raíz sea de tipo "red"');
  }
  const trBranches = net.branches.filter((b) => b.kind === 'transformador');
  if (trBranches.length !== 1) err('$.network.branches', 'debe haber exactamente una rama de tipo transformador (alcance inicial)');
  else if (t && trBranches[0].id !== t.branch) err('$.transformer.branch', 'no coincide con la rama de tipo transformador');
  const nodeSide = new Map(net.nodes.map((n) => [n.id, n.side]));
  net.branches.forEach((b, i) => {
    if (b.kind === 'transformador') {
      if (nodeSide.get(b.from) !== 'MT' || nodeSide.get(b.to) !== 'BT') err(`$.network.branches[${i}]`, 'el transformador debe ir de un nodo MT a un nodo BT');
    } else if (nodeSide.has(b.from) && nodeSide.has(b.to) && nodeSide.get(b.from) !== nodeSide.get(b.to)) {
      err(`$.network.branches[${i}]`, 'solo el transformador puede unir nodos MT y BT');
    }
  });

  // Banco
  const bank = cfg.capacitorBank;
  if (!isObj(bank)) err('$.capacitorBank', 'objeto obligatorio');
  else {
    if (!isStr(bank.id) || registry.has(bank.id)) err('$.capacitorBank.id', 'ID obligatorio y único');
    else registry.add(bank.id);
    if (!nodeIds.has(bank.bus)) err('$.capacitorBank.bus', `nodo inexistente: "${bank.bus}"`);
    else if (nodeSide.get(bank.bus) !== 'BT') err('$.capacitorBank.bus', 'el banco debe estar en una barra BT');
    if (!breakerIds.has(bank.breaker)) err('$.capacitorBank.breaker', `interruptor inexistente: "${bank.breaker}"`);
    else if (usedBreakers.has(bank.breaker)) err('$.capacitorBank.breaker', 'interruptor ya asignado a una rama');
    else usedBreakers.add(bank.breaker);
    num(bank, 'steps', '$.capacitorBank', { int: true, min: 1, max: 32 });
    num(bank, 'stepKvar', '$.capacitorBank', { exMin: 0 });
    num(bank, 'vRated_V', '$.capacitorBank', { exMin: 0 });
    const ctl = bank.controller;
    if (!isObj(ctl)) err('$.capacitorBank.controller', 'objeto obligatorio');
    else {
      str(ctl, 'mode', '$.capacitorBank.controller', { enum: ['manual', 'auto'] });
      num(ctl, 'targetPf', '$.capacitorBank.controller', { exMin: 0, max: 1 });
      num(ctl, 'deadband_kvar', '$.capacitorBank.controller', { min: 0, optional: true });
      num(ctl, 'dwell_s', '$.capacitorBank.controller', { min: 0, optional: true });
      num(ctl, 'reconnectLockout_s', '$.capacitorBank.controller', { min: 0, optional: true });
    }
  }
  for (const id of breakerIds) if (!usedBreakers.has(id)) warn('$.breakers', `interruptor "${id}" no asignado a ningún elemento`);

  // Analizadores
  const meterIds = uniqueIds(cfg.meters, '$.meters', col, registry);
  (cfg.meters || []).forEach((m, i) => {
    const p = `$.meters[${i}]`;
    if (!branchIds.has(m.branch)) err(`${p}.branch`, `rama inexistente: "${m.branch}"`);
    str(m, 'end', p, { enum: ['from', 'to'] });
    str(m, 'voltageRef', p, { enum: ['branch', 'bus'], optional: true });
  });
  if (isObj(bank?.controller) && !meterIds.has(bank.controller.meter)) err('$.capacitorBank.controller.meter', `analizador inexistente: "${bank.controller.meter}"`);

  // Métodos de arranque (P-5)
  if (!isObj(cfg.startMethods)) err('$.startMethods', 'objeto obligatorio');
  else
    for (const [k, m] of Object.entries(cfg.startMethods)) {
      const p = `$.startMethods.${k}`;
      num(m, 'kI', p, { exMin: 0, max: 10 });
      num(m, 'pf', p, { exMin: 0, max: 1 });
      num(m, 'duration_s', p, { exMin: 0 });
    }

  // Procesos y cargas
  const processIds = uniqueIds(cfg.processes, '$.processes', col, registry);
  const feederIds = new Set(net.branches.filter((b) => b.kind === 'alimentador').map((b) => b.id));
  uniqueIds(cfg.loads, '$.loads', col, registry);
  (cfg.loads || []).forEach((l, i) => {
    const p = `$.loads[${i}]`;
    if (!feederIds.has(l.feeder)) err(`${p}.feeder`, `alimentador inexistente: "${l.feeder}"`);
    if (!processIds.has(l.process)) err(`${p}.process`, `proceso inexistente: "${l.process}"`);
    str(l, 'kind', p, { enum: ['motor', 'agregada'] });
    if (l.kind === 'motor') {
      num(l, 'pn_kW', p, { exMin: 0 });
      num(l, 'pfN', p, { exMin: 0, max: 1 });
      num(l, 'etaN', p, { exMin: 0, exMax: 1 });
      num(l, 'p0Factor', p, { min: 0, max: 1 }); // P0 compatible con las pérdidas nominales
      num(l, 'q0Factor', p, { min: 0, exMax: 1 });
      if (!isObj(cfg.startMethods) || !(l.start in cfg.startMethods)) err(`${p}.start`, `método de arranque inexistente: "${l.start}"`);
    } else if (l.kind === 'agregada') {
      num(l, 'pCon_kW', p, { exMin: 0 });
      num(l, 'pf', p, { exMin: 0, max: 1 });
      str(l, 'model', p, { enum: ['P', 'I', 'Z'] });
      if (l.etaN !== null && l.etaN !== undefined) warn(`${p}.etaN`, 'el rendimiento no aplica a cargas agregadas y se ignora');
    }
  });

  if (!isObj(cfg.production)) err('$.production', 'objeto obligatorio');
  else {
    str(cfg.production, 'unit', '$.production');
    num(cfg.production, 'capacity_per_h', '$.production', { exMin: 0 });
  }
  const lim = cfg.limits;
  if (!isObj(lim)) err('$.limits', 'objeto obligatorio');
  else {
    num(lim, 'warn_pct', '$.limits', { exMin: 0 });
    num(lim, 'overloadAbove_pct', '$.limits', { exMin: 0 });
    if (isNum(lim.warn_pct) && isNum(lim.overloadAbove_pct) && lim.warn_pct > lim.overloadAbove_pct) err('$.limits.warn_pct', 'debe ser ≤ overloadAbove_pct');
    num(lim, 'overloadDelay_s', '$.limits', { min: 0, optional: true });
    num(lim, 'severeUndervoltage_pu', '$.limits', { exMin: 0, exMax: 1 });
    num(lim, 'undervoltage_pu', '$.limits', { exMin: 0, exMax: 1, optional: true });
    num(lim, 'overvoltage_pu', '$.limits', { exMin: 1, optional: true });
  }
  if (!isObj(cfg.solver)) err('$.solver', 'objeto obligatorio');
  else {
    num(cfg.solver, 'tol_pu', '$.solver', { exMin: 0, max: 1e-3 });
    num(cfg.solver, 'maxIter', '$.solver', { int: true, min: 1, max: 1000 });
  }
  return { ok: col.errors.length === 0, errors: col.errors, warnings: col.warnings };
}

/** Valida un estado de mando frente a un modelo compilado. */
export function validateState(model, state) {
  const col = makeCollector();
  const { err, num } = col;
  if (!isObj(state)) {
    err('state', 'debe ser un objeto');
    return { ok: false, errors: col.errors };
  }
  if (!isObj(state.grid)) err('state.grid', 'objeto obligatorio');
  else {
    if (typeof state.grid.present !== 'boolean') err('state.grid.present', 'debe ser booleano');
    num(state.grid, 'vPu', 'state.grid', { min: 0, max: 1.5 });
  }
  if (!isObj(state.breakers)) err('state.breakers', 'objeto obligatorio');
  else {
    for (const [id, v] of Object.entries(state.breakers)) {
      if (!model.breakerIds.has(id)) err(`state.breakers.${id}`, 'interruptor inexistente');
      else if (v !== 'cerrado' && v !== 'abierto' && v !== 'disparado') err(`state.breakers.${id}`, 'debe ser "cerrado", "abierto" o "disparado"');
    }
    for (const id of model.breakerIds) if (!(id in state.breakers)) err(`state.breakers.${id}`, 'estado ausente');
  }
  if (!isObj(state.loads)) err('state.loads', 'objeto obligatorio');
  else {
    for (const id of Object.keys(state.loads)) if (!model.loadIndex.has(id)) err(`state.loads.${id}`, 'carga inexistente');
    for (const load of model.loads) {
      const ls = state.loads[load.id];
      const p = `state.loads.${load.id}`;
      if (!isObj(ls)) {
        err(p, 'estado ausente');
        continue;
      }
      const allowed = load.kind === 'motor' ? ['apagado', 'marcha', 'arranque'] : ['apagado', 'marcha'];
      if (!allowed.includes(ls.state)) err(`${p}.state`, `estado no permitido: "${ls.state}"`);
      if (load.kind === 'motor') num(ls, 'x', p, { min: 0, max: 1 });
      else num(ls, 'u', p, { min: 0, max: 1 });
    }
  }
  if (!isObj(state.bank)) err('state.bank', 'objeto obligatorio');
  else num(state.bank, 'steps', 'state.bank', { int: true, min: 0, max: model.bank.steps });
  return { ok: col.errors.length === 0, errors: col.errors };
}

const ISO_LIMA_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?-05:00$/;
const ALLOWED_STEPS = [1, 2, 5, 10];
/** Mismas restricciones para editor, importación y órdenes del reloj. */
export function commandError({ type, target, params = {} }, model) {
  if (!isStr(type)) return 'Tipo de evento inválido';
  if (!isObj(params)) return 'Parámetros inválidos';
  const { vPu, steps, mode, meter, targetPf, x, u, state, rate_per_h } = params;
  if (type.startsWith('grid.')) {
    if (target != null && target !== 'RED') return 'Red inexistente';
    if (type === 'grid.voltage' || (type === 'grid.restore' && vPu !== undefined)) {
      if (!isNum(vPu) || vPu < 0 || vPu > 1.5) return 'Tensión de red inválida';
    }
  }
  if (type.startsWith('breaker.') && model && !model.breakerIds.has(target)) return 'Interruptor inexistente';
  if (type.startsWith('load.')) {
    const load = model?.loadIndex.get(target);
    if (model && !load) return 'Carga inexistente';
    if ([x,u].some(v => v !== undefined && (!isNum(v) || v < 0 || v > 1))) return 'Factor de carga inválido';
    if (load && (load.kind === 'motor' ? u : x) !== undefined) return 'Factor incompatible con la carga';
    if (state !== undefined && !['apagado','marcha','arranque'].includes(state)) return 'Estado inválido';
    if (state === 'arranque' && load && load.kind !== 'motor') return 'Arranque incompatible';
    if (params.releaseManual !== undefined && typeof params.releaseManual !== 'boolean') return 'Modo de carga inválido';
  }
  if (type.startsWith('bank.') && target != null && model && target !== model.bank.id) return 'Banco inexistente';
  if (type === 'bank.steps' && (!Number.isInteger(steps) || steps < 0 || (model && steps > model.bank.steps))) return 'Etapas fuera de rango';
  if (type === 'bank.mode') {
    if (!['auto','manual'].includes(mode)) return 'Modo inválido';
    if (meter !== undefined && !['PM-00','SUM-MT'].includes(meter)) return 'Medidor de regulación inválido';
    if (targetPf !== undefined && (!isNum(targetPf) || targetPf <= 0 || targetPf > 1)) return 'FP inválido';
  }
  if (type === 'production.request' && rate_per_h !== null && (!isNum(rate_per_h) || rate_per_h < 0)) return 'Producción inválida';
  if (type === 'alarm.ack' && target != null && !isStr(target) && !Number.isInteger(target)) return 'Alarma inválida';
  return null;
}

const ALLOWED_EVENT_TYPES = [
  'grid.voltage', 'grid.interruption', 'grid.restore',
  'breaker.open', 'breaker.close', 'breaker.reset',
  'load.start', 'load.stop', 'load.set',
  'bank.steps', 'bank.mode', 'production.request', 'alarm.ack',
];
const OVERRIDE_ALLOWLIST = [
  'transformer.tap_pct',
  'grid.model',
  'capacitorBank.controller.mode',
  'capacitorBank.controller.targetPf',
  'capacitorBank.controller.meter',
  'capacitorBank.controller.deadband_kvar',
  'capacitorBank.controller.dwell_s',
  'capacitorBank.controller.reconnectLockout_s',
  'limits.warn_pct',
  'limits.overloadAbove_pct',
  'limits.overloadDelay_s',
  'shifts',
];
const LOAD_OVERRIDE_RE = /^loads\.([A-Za-z0-9_-]+)\.(pn_kW|pCon_kW|pfN|pf|etaN|start)$/;
const CAP_ALIASES = {
  'generacion-aislada': 'generacionAislada',
  'multiples-transformadores': 'multiplesTransformadores',
};

export function isAllowedOverridePath(path, model = null) {
  if (OVERRIDE_ALLOWLIST.includes(path)) return true;
  const m = LOAD_OVERRIDE_RE.exec(path);
  if (!m) return false;
  if (model && !model.loadIndex.has(m[1])) return false;
  return true;
}

/**
 * Valida un escenario frente al esquema scenario.schema.json, al modelo de planta
 * y a las capacidades del motor (D-15, U03).
 */
export function validateScenario(sc, model) {
  const col = makeCollector();
  const { err, warn, num, str } = col;
  if (!isObj(sc)) {
    err('$', 'el escenario debe ser un objeto JSON');
    return { ok: false, errors: col.errors, warnings: col.warnings };
  }
  str(sc, 'schemaVersion', '$');
  if (isStr(sc.schemaVersion) && Number(sc.schemaVersion.split('.')[0]) !== SUPPORTED_SCENARIO_SCHEMA_MAJOR)
    err('$.schemaVersion', `versión de esquema de escenario no soportada: ${sc.schemaVersion}`);
  str(sc, 'scenarioId', '$');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(sc.scenarioId)) err('$.scenarioId', 'Identificador inválido');
  if (sc.productionProfileFrom_s !== undefined) num(sc, 'productionProfileFrom_s', '$', { int:true, min:0, max:sc.duration_s });
  str(sc, 'plantId', '$');
  str(sc, 'plantConfigVersion', '$');
  str(sc, 'title', '$');
  if (model && isStr(sc.plantId) && sc.plantId !== model.plantId)
    err('$.plantId', `no coincide con la planta cargada ("${model.plantId}")`);
  if (model && isStr(sc.plantConfigVersion) && sc.plantConfigVersion !== model.configVersion)
    warn('$.plantConfigVersion', `versión de configuración distinta a la planta (${model.configVersion})`);

  if (!isStr(sc.start) || !ISO_LIMA_RE.test(sc.start))
    err('$.start', 'debe ser fecha ISO 8601 con desplazamiento -05:00');
  num(sc, 'duration_s', '$', { int: true, min: 3600, max: 2592000 });
  num(sc, 'seed', '$', { int: true, min: 0, max: 4294967295 });

  const step = sc.step_s ?? 10;
  if (!ALLOWED_STEPS.includes(step)) err('$.step_s', `paso no permitido (permitidos: ${ALLOWED_STEPS.join(', ')})`);
  const logInt = sc.logInterval_s ?? 60;
  if (!Number.isInteger(logInt) || logInt < 1) err('$.logInterval_s', 'debe ser entero ≥ 1');
  else {
    if (ALLOWED_STEPS.includes(step) && logInt % step !== 0) err('$.logInterval_s', `debe ser múltiplo de step_s (${step})`);
    if (logInt < 10 && isNum(sc.duration_s) && sc.duration_s > 86400)
      err('$.logInterval_s', 'registro < 10 s solo permitido para duraciones ≤ 1 día (86 400 s, D-15)');
  }

  if (sc.requestedProduction !== undefined) {
    if (!Array.isArray(sc.requestedProduction)) err('$.requestedProduction', 'debe ser un arreglo');
    else {
      sc.requestedProduction.forEach((seg, i) => {
        const p = `$.requestedProduction[${i}]`;
        num(seg, 'from_s', p, { int: true, min: 0 });
        num(seg, 'rate_per_h', p, { min: 0 });
      });
    }
  }

  if (sc.overrides !== undefined) {
    if (!Array.isArray(sc.overrides)) err('$.overrides', 'debe ser un arreglo');
    else {
      sc.overrides.forEach((ov, i) => {
        const p = `$.overrides[${i}]`;
        str(ov, 'path', p);
        if (isStr(ov?.path) && !isAllowedOverridePath(ov.path, model))
          err(`${p}.path`, `ruta fuera de la lista blanca editable: "${ov.path}"`);
      });
    }
  }

  if (sc.events !== undefined) {
    if (!Array.isArray(sc.events)) err('$.events', 'debe ser un arreglo');
    else {
      sc.events.forEach((ev, i) => {
        const p = `$.events[${i}]`;
        num(ev, 't_s', p, { int: true, min: 0, max: sc.duration_s });
        const problem = isStr(ev?.type) && commandError(ev, model);
        if (problem) err(p, problem);
        str(ev, 'type', p, { enum: ALLOWED_EVENT_TYPES });
      });
    }
  }

  if (sc.profileMode !== undefined) {
    str(sc, 'profileMode', '$', { enum: ['referencia', 'realista'] });
  }

  // U03: validar capacidades requeridas y estructura de retos
  if (sc.challenge !== undefined) {
    if (!isObj(sc.challenge)) err('$.challenge', 'debe ser un objeto');
    else {
      if (sc.challenge.mode !== undefined) {
        str(sc.challenge, 'mode', '$.challenge', { enum: ['libre', 'guiado', 'evaluacion'] });
      }
      if (Array.isArray(sc.challenge.requires)) {
        sc.challenge.requires.forEach((cap, i) => {
          const norm = CAP_ALIASES[cap] ?? cap;
          if (!CAPABILITIES[norm])
            err(`$.challenge.requires[${i}]`, `capacidad "${cap}" no disponible en el motor actual (U03)`);
        });
      }
      if (sc.challenge.objectives !== undefined) {
        if (!Array.isArray(sc.challenge.objectives)) err('$.challenge.objectives', 'debe ser un arreglo');
        else {
          sc.challenge.objectives.forEach((obj, i) => {
            const p = `$.challenge.objectives[${i}]`;
            str(obj, 'id', p);
            str(obj, 'metric', p);
            str(obj, 'operator', p, { enum: ['<=', '>=', '==', 'between'] });
            num(obj, 'value', p);
            if (obj?.operator === 'between') num(obj, 'maxValue', p);
          });
        }
      }
    }
  }

  return { ok: col.errors.length === 0, errors: col.errors, warnings: col.warnings };
}
