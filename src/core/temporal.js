// EnerLab Industrial — motor temporal H2 (reloj virtual, perfiles, arranques, banco auto,
// protecciones temporizadas, alarmas, producción e integración de energía/demanda 15 min).
// Módulo puro: sin DOM ni almacenamiento. Usa solveStatic() del motor H1 en cada instante.

import { commandError } from './validation.js';
import { cloneState, defaultState } from './model.js';
import { solveStatic } from './simulator.js';
import {
  ALLOWED_SPEEDS,
  computeNextTime_s,
  createClock,
  formatIsoLima,
  limaParts,
} from './clock.js';
import { createCommandQueue, enqueueCommand, nextCommandTime_s, popDueCommands } from './commands.js';
import { createEventLog, recordEvent } from './events.js';
import {
  advanceBankController,
  createBankController,
  evaluateAutoBankDirection,
  isValidSteps,
  nextBankControllerEvent_s,
} from './compensation.js';
import {
  advanceProtection,
  clearProtectionTrip,
  createProtectionState,
  evaluateBreakerReset,
  nextProtectionEvent_s,
} from './protection.js';
import { acknowledgeAlarm, alarmSnapshot, createAlarmManager, syncAlarm } from './alarms.js';
import { createEnergyTracker, DEFAULT_PEAK_HOURS, energySummary, integrateStep } from './energy.js';
import {
  computeProfileSetpoints,
  DEFAULT_CIP_WINDOWS,
  evaluateEnvironment,
} from './profiles.js';
import {
  computeIde,
  createProductionTracker,
  evaluateProduction,
  integrateProduction,
} from './production.js';
import { ND } from './units.js';

/**
 * Crea una instancia de simulación temporal determinista sobre un modelo compilado.
 *
 * @param {object} model modelo compilado (compileModel)
 * @param {object} [opts]
 * @param {object} [opts.scenario] escenario validado (data/scenarios/*.json)
 * @param {object} [opts.initialState] estado inicial de mandos (por defecto defaultState)
 * @param {boolean} [opts.useProfiles=true] aplicar perfiles horarios/ambientales de planta
 * @param {boolean} [opts.profileMotorStart=false] usar arranque transitorio cuando el perfil enciende un motor
 * @param {number} [opts.seed=20261219] semilla determinista (32 bits)
 * @param {string} [opts.startIso] fecha inicial ISO -05:00
 * @param {number} [opts.step_s=10] paso eléctrico base (1, 2, 5 o 10 s)
 * @param {number} [opts.duration_s=86400] horizonte de simulación [s]
 * @param {number} [opts.speed=1] multiplicador de velocidad (1, 60, 360, 1440, 10080)
 * @param {'manual'|'auto'} [opts.bankMode] modo inicial del banco
 * @param {object} [opts.peakHours] horario punta didáctico
 * @param {boolean} [opts.disableCip=false] desactivar ventanas CIP automáticas
 * @param {object} [opts.cipWindows] ventanas CIP personalizadas
 * @param {Array} [opts.requestedProduction] tramos de producción solicitada
 * @param {number} [opts.overloadDelay_s] sobreescritura opcional del retardo de sobrecarga [s]
 * @param {object} [opts.bankController] sobreescritura opcional de parámetros del controlador del banco
 */
export function createSimulation(model, opts = {}) {
  const sc = opts.scenario ?? null;
  const seed = (opts.seed ?? sc?.seed ?? 20261219) >>> 0;
  const startIso = opts.startIso ?? sc?.start ?? '2026-03-02T00:00:00-05:00';
  const step_s = opts.step_s ?? sc?.step_s ?? 10;
  const duration_s = opts.duration_s ?? sc?.duration_s ?? 86400;
  const speed = opts.speed ?? 1;
  const useProfiles = opts.useProfiles ?? true;
  const profileMotorStart = opts.profileMotorStart ?? false;
  const disableCip = opts.disableCip ?? false;
  const cipWindows = opts.cipWindows ?? model.profile?.stopWindows ?? DEFAULT_CIP_WINDOWS;
  const peakHours = opts.peakHours ?? DEFAULT_PEAK_HOURS;
  const profileMode = opts.profileMode ?? sc?.profileMode ?? 'referencia';
  const productionSegments = (opts.requestedProduction ?? sc?.requestedProduction ?? null)
    ? [...(opts.requestedProduction ?? sc.requestedProduction)].sort((a, b) => a.from_s - b.from_s)
    : null;

  const clock = createClock({ startIso, step_s, duration_s, speed });
  const state = cloneState(opts.initialState ?? defaultState(model));
  const bankCtl = createBankController(model.bank);
  if (opts.bankController) Object.assign(bankCtl, opts.bankController);
  if (opts.bankMode) bankCtl.mode = opts.bankMode;

  const prot = createProtectionState(model);
  if (opts.overloadDelay_s !== undefined) prot.overloadDelay_s = opts.overloadDelay_s;

  const alarms = createAlarmManager();
  const events = createEventLog();
  // Bitácora de intervención independiente de los mensajes visibles y los eventos del escenario.
  const actions = [];
  const controls = [];
  const profileFrom = sc?.productionProfileFrom_s ?? Infinity;
  const cmdQueue = createCommandQueue(
    (sc?.events ?? []).map((e) => ({ ...e, source: 'escenario' }))
  );
  const energy = createEnergyTracker(
    model.meters.map((m) => m.id),
    clock.startEpoch_s,
    peakHours
  );
  const prodTracker = createProductionTracker(model);

  const motorStarts = new Map(); // loadId -> { end_s, targetX, method }
  const manualLoadOverrides = new Set();
  let manualProductionRate = opts.requestedProductionRate ?? null;
  let lastEnv = null;
  let lastResult = null;
  let solverOpts = opts.solverOpts ?? {};
  const extremes = {
    maxT1Loading_pct: 0,
    minBusVoltage_pu: null,
    tripsCount: 0,
  };

  // ---------- aplicación de comandos / eventos ----------
  function startMotor(loadId, targetX, t_s, source) {
    const load = model.loadIndex.get(loadId);
    if (!load) return { ok: false, reason: 'carga-inexistente' };
    if (load.kind !== 'motor') {
      state.loads[loadId] = { state: 'marcha', u: targetX ?? state.loads[loadId].u };
      return { ok: true };
    }
    const method = model.startMethods[load.start];
    const x = targetX ?? state.loads[loadId].x ?? 1;
    // Si ya está en marcha o arranque, solo actualizamos la consigna de carga x
    if (state.loads[loadId].state === 'marcha') {
      state.loads[loadId].x = x;
      return { ok: true };
    }
    if (state.loads[loadId].state === 'arranque') {
      const info = motorStarts.get(loadId);
      if (info) info.targetX = x;
      return { ok: true };
    }
    state.loads[loadId] = { state: 'arranque', x };
    motorStarts.set(loadId, { end_s: t_s + method.duration_s, targetX: x, method: load.start });
    recordEvent(events, {
      t_s,
      source,
      type: 'motor.arranque-iniciado',
      target: loadId,
      message: `Arranque (${method.name}, ${method.duration_s} s, kI=${method.kI.toFixed(1).replace('.', ',')}, FP=${method.pf.toFixed(2).replace('.', ',')})`,
      data: { method: load.start, duration_s: method.duration_s, targetX: x },
    });
    return { ok: true };
  }

  function applyCommand(cmd) {
    const t_s = clock.t_s;
    const { type, target, params = {}, source = 'comando' } = cmd;

    const problem = commandError(cmd, model);
    if (problem) return recordEvent(events, { t_s, source, type, target, status:'rechazado', message:problem });

    if (type === 'breaker.open') {
      if (!model.breakerIds.has(target)) {
        return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Interruptor inexistente' });
      }
      if (state.breakers[target] === 'disparado') {
        return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Interruptor ya disparado; requiere rearme' });
      }
      state.breakers[target] = 'abierto';
      return recordEvent(events, { t_s, source, type, target, message: `Apertura manual de ${target}` });
    }

    if (type === 'breaker.close') {
      if (!model.breakerIds.has(target)) {
        return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Interruptor inexistente' });
      }
      if (state.breakers[target] === 'disparado') {
        return recordEvent(events, {
          t_s, source, type, target, status: 'rechazado',
          message: `Cierre bloqueado en ${target}: disparado por protección (requiere rearme previo)`,
          data: { reason: 'requiere-rearme' },
        });
      }
      state.breakers[target] = 'cerrado';
      return recordEvent(events, { t_s, source, type, target, message: `Cierre de ${target}` });
    }

    if (type === 'breaker.reset') {
      if (!model.breakerIds.has(target)) {
        return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Interruptor inexistente' });
      }
      const chk = evaluateBreakerReset(model, prot, state, target);
      if (!chk.allowed) {
        return recordEvent(events, {
          t_s, source, type, target, status: 'rechazado',
          message: chk.reason === 'condicion-persiste'
            ? `Rearme rechazado en ${target}: persiste condición de sobrecarga (${chk.prospectiveLoading_pct.toFixed(1)} %)`
            : `Rearme no aplicable en ${target} (${chk.reason})`,
          data: chk,
        });
      }
      clearProtectionTrip(prot, target);
      state.breakers[target] = 'abierto';
      syncAlarm(alarms, {
        key: `${target}:disparo`,
        target,
        type: 'disparo',
        severity: 'critica',
        message: `Disparo rearmado en ${target}`,
        present: false,
        t_s,
      });
      return recordEvent(events, {
        t_s, source, type, target,
        message: `Rearme aceptado en ${target} (carga prospectiva ${chk.prospectiveLoading_pct.toFixed(1)} %); queda abierto listo para cierre`,
        data: chk,
      });
    }

    if (type === 'load.start') {
      const load = model.loadIndex.get(target);
      if (!load) return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Carga inexistente' });
      manualLoadOverrides.add(target);
      const val = load.kind === 'motor' ? (params.x ?? state.loads[target].x ?? 1) : (params.u ?? state.loads[target].u ?? 1);
      startMotor(target, val, t_s, source);
      return recordEvent(events, { t_s, source, type, target, message: `Orden de marcha en ${target}` });
    }

    if (type === 'load.stop') {
      const load = model.loadIndex.get(target);
      if (!load) return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Carga inexistente' });
      manualLoadOverrides.add(target);
      motorStarts.delete(target);
      state.loads[target] = load.kind === 'motor'
        ? { state: 'apagado', x: state.loads[target].x }
        : { state: 'apagado', u: state.loads[target].u };
      return recordEvent(events, { t_s, source, type, target, message: `Paro de ${target}` });
    }

    if (type === 'load.set') {
      const load = model.loadIndex.get(target);
      if (!load) return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Carga inexistente' });
      if (params.releaseManual) {
        manualLoadOverrides.delete(target);
        return recordEvent(events, { t_s, source, type, target, message: `Control de ${target} devuelto a perfil automático` });
      }
      manualLoadOverrides.add(target);
      if (params.state === 'apagado') {
        motorStarts.delete(target);
        state.loads[target] = load.kind === 'motor'
          ? { state: 'apagado', x: params.x ?? state.loads[target].x }
          : { state: 'apagado', u: params.u ?? state.loads[target].u };
      } else if (load.kind === 'motor') {
        const x = params.x ?? state.loads[target].x;
        if (!(x >= 0 && x <= 1)) return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Factor x fuera de [0, 1]' });
        if (params.state === 'arranque') {
          startMotor(target, x, t_s, source);
        } else {
          motorStarts.delete(target);
          state.loads[target] = { state: params.state ?? state.loads[target].state, x };
        }
      } else {
        const u = params.u ?? state.loads[target].u;
        if (!(u >= 0 && u <= 1)) return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: 'Factor u fuera de [0, 1]' });
        state.loads[target] = { state: params.state ?? state.loads[target].state, u };
      }
      return recordEvent(events, { t_s, source, type, target, message: `Ajuste de ${target}`, data: { ...state.loads[target] } });
    }

    if (type === 'bank.mode') {
      const mode = params.mode;
      if (mode !== 'manual' && mode !== 'auto') {
        return recordEvent(events, { t_s, source, type, target: model.bank.id, status: 'rechazado', message: `Modo inválido: ${mode}` });
      }
      bankCtl.mode = mode;
      bankCtl.pendingDir = 0;
      bankCtl.dwellElapsed_s = 0;
      if (params.targetPf !== undefined) bankCtl.targetPf = params.targetPf;
      if (params.meter !== undefined) bankCtl.meter = params.meter;
      return recordEvent(events, { t_s, source, type, target: model.bank.id, message: `Banco en modo ${mode}` });
    }

    if (type === 'bank.steps') {
      const steps = params.steps;
      if (!isValidSteps(model.bank, steps)) {
        return recordEvent(events, { t_s, source, type, target: model.bank.id, status: 'rechazado', message: `Etapas fuera de rango: ${steps}` });
      }
      if (bankCtl.mode === 'auto') {
        return recordEvent(events, { t_s, source, type, target: model.bank.id, status: 'rechazado', message: 'Cambie el banco a modo manual para fijar etapas manualmente' });
      }
      if (steps > state.bank.steps && bankCtl.lockoutRemaining_s > 0) {
        return recordEvent(events, { t_s, source, type, target:model.bank.id, status:'rechazado',
          message:`Reconexión bloqueada durante ${bankCtl.lockoutRemaining_s} s` });
      }
      state.bank.steps = steps;
      return recordEvent(events, { t_s, source, type, target: model.bank.id, message: `Banco fijado manualmente en ${steps} etapas` });
    }

    if (type === 'alarm.ack') {
      const res = acknowledgeAlarm(alarms, target ?? params.alarmId ?? '*', t_s);
      return recordEvent(events, {
        t_s, source, type, target: target ?? '*',
        status: res.ok ? 'aplicado' : 'rechazado',
        message: res.ok ? `Reconocimiento de ${res.count} alarma(s)` : 'No hay alarmas pendientes de reconocer para ese destino',
      });
    }

    if (type === 'production.request') {
      const rate = params.rate_per_h;
      if (rate === null) {
        manualProductionRate = null;
        return recordEvent(events, { t_s, source, type, message: 'Producción solicitada devuelta al perfil' });
      }
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) {
        return recordEvent(events, { t_s, source, type, status: 'rechazado', message: 'Tasa de producción inválida' });
      }
      manualProductionRate = rate;
      return recordEvent(events, { t_s, source, type, message: `Producción solicitada: ${String(rate).replace(".", ",")} ${model.production.unit}/h` });
    }

    if (type === 'sim.speed') {
      const sp = params.speed;
      if (!ALLOWED_SPEEDS.includes(sp)) {
        return recordEvent(events, { t_s, source, type, status: 'rechazado', message: `Velocidad no permitida: ${sp}` });
      }
      clock.speed = sp;
      return recordEvent(events, { t_s, source, type, message: `Velocidad ajustada a ×${sp}` });
    }

    if (type === 'grid.voltage') {
      const vPu = params.vPu;
      if (typeof vPu !== 'number' || !Number.isFinite(vPu) || vPu < 0 || vPu > 1.5) {
        return recordEvent(events, { t_s, source, type, status: 'rechazado', message: `Tensión de red inválida: ${vPu}` });
      }
      state.grid.vPu = vPu;
      state.grid.present = vPu > 0;
      return recordEvent(events, { t_s, source, type, target: 'RED', message: `Tensión de red ajustada a ${String(vPu).replace(".", ",")} pu` });
    }

    if (type === 'grid.interruption') {
      state.grid.present = false;
      return recordEvent(events, { t_s, source, type, target: 'RED', message: 'Interrupción del suministro de red pública' });
    }

    if (type === 'grid.restore') {
      state.grid.vPu = params.vPu ?? 1;
      state.grid.present = state.grid.vPu > 0;
      return recordEvent(events, { t_s, source, type, target: 'RED', message: `Restablecimiento de red pública (${String(state.grid.vPu).replace(".", ",")} pu)` });
    }

    return recordEvent(events, { t_s, source, type, target, status: 'rechazado', message: `Tipo de comando no soportado: ${type}` });
  }

  // ---------- aplicación de perfiles en el instante actual ----------
  function applyProfilesAtCurrentTime(isInit = false) {
    const epoch_s = clock.startEpoch_s + clock.t_s;
    lastEnv = evaluateEnvironment(model, seed, epoch_s, clock.t_s, {
      segments: clock.t_s < profileFrom ? productionSegments : null,
      manualRate_per_h: manualProductionRate,
      disableCip,
      cipWindows,
      profileMode,
    });
    if (!useProfiles) return;

    const setpoints = computeProfileSetpoints(model, seed, lastEnv, state.loads, manualLoadOverrides);
    for (const load of model.loads) {
      if (manualLoadOverrides.has(load.id)) continue;
      const cur = state.loads[load.id];
      const sp = setpoints[load.id];
      if (load.kind === 'motor') {
        if (cur.state === 'arranque') {
          if (sp.state === 'apagado') {
            motorStarts.delete(load.id);
            state.loads[load.id] = { state: 'apagado', x: sp.x };
          } else {
            const info = motorStarts.get(load.id);
            if (info) info.targetX = sp.x;
          }
        } else if (cur.state === 'apagado' && sp.state === 'marcha' && !isInit && profileMotorStart) {
          startMotor(load.id, sp.x, clock.t_s, 'perfil');
        } else {
          state.loads[load.id] = { state: sp.state, x: sp.x };
        }
      } else {
        state.loads[load.id] = { state: sp.state, u: sp.u };
      }
    }
  }

  // ---------- sincronización de alarmas a partir del StepResult ----------
  function syncSystemAlarms(res) {
    const t_s = clock.t_s;

    // Pérdida de red
    syncAlarm(alarms, {
      key: 'RED:perdida-red',
      target: 'RED',
      type: 'perdida-red',
      severity: 'critica',
      message: 'Pérdida de tensión en la red pública',
      present: !state.grid.present || state.grid.vPu <= 0,
      t_s,
    });

    // Flujo no convergente (P-4)
    syncAlarm(alarms, {
      key: 'SIM:no-convergente',
      target: 'SIM',
      type: 'no-convergente',
      severity: 'critica',
      message: `Flujo de potencia no convergente (${res.failureReason ?? 'sin causa'})`,
      present: !res.converged,
      t_s,
    });

    if (!res.converged) return;

    // Tensiones en barras BT (P-1, T-05)
    for (const n of model.nodes) {
      if (n.side !== 'BT') continue;
      const b = res.buses[n.id];
      const cond = b?.energized ? b.condition : null;
      syncAlarm(alarms, {
        key: `${n.id}:subtension-severa`,
        target: n.id,
        type: 'subtension-severa',
        severity: 'critica',
        message: `Subtensión severa en ${n.id} (${b?.v_pu?.toFixed(3).replace('.', ',')} pu)`,
        value: b?.v_pu ?? null,
        unit: 'pu',
        present: cond === 'subtension-severa',
        t_s,
      });
      syncAlarm(alarms, {
        key: `${n.id}:subtension`,
        target: n.id,
        type: 'subtension',
        severity: 'aviso',
        message: `Subtensión en ${n.id} (${b?.v_pu?.toFixed(3).replace('.', ',')} pu)`,
        value: b?.v_pu ?? null,
        unit: 'pu',
        present: cond === 'subtension',
        t_s,
      });
      syncAlarm(alarms, {
        key: `${n.id}:sobretension`,
        target: n.id,
        type: 'sobretension',
        severity: 'aviso',
        message: `Sobretensión en ${n.id} (${b?.v_pu?.toFixed(3).replace('.', ',')} pu)`,
        value: b?.v_pu ?? null,
        unit: 'pu',
        present: cond === 'sobretension',
        t_s,
      });
    }

    // Cargabilidad de T1 y alimentadores (P-2, P-6)
    for (const target of Object.values(prot.targets)) {
      const br = res.branches[target.id];
      const cls = br?.energized ? br.loadingClass : null;
      syncAlarm(alarms, {
        key: `${target.id}:aviso-carga`,
        target: target.id,
        type: 'aviso-carga',
        severity: 'aviso',
        message: `Aviso de carga en ${target.id} (${br?.loading_pct?.toFixed(1).replace('.', ',')} %)`,
        value: br?.loading_pct ?? null,
        unit: '%',
        present: cls === 'aviso',
        t_s,
      });
      syncAlarm(alarms, {
        key: `${target.id}:sobrecarga`,
        target: target.id,
        type: 'sobrecarga',
        severity: 'critica',
        message: `Sobrecarga en ${target.id} (${br?.loading_pct?.toFixed(1).replace('.', ',')} % > ${prot.overloadAbove_pct} %)`,
        value: br?.loading_pct ?? null,
        unit: '%',
        present: cls === 'sobrecarga',
        t_s,
      });
    }
  }

  // ---------- evaluación instantánea del estado actual ----------
  function evaluateInstant({ light = false } = {}) {
    const t_s = clock.t_s;
    const epoch_s = clock.startEpoch_s + t_s;
    const res = solveStatic(model, state, { ...solverOpts, t_s, skipValidation: true });

    // Si un motor en arranque quedó sin tensión, se aborta su arranque
    for (const [loadId] of [...motorStarts.entries()]) {
      if (!res.loads?.[loadId]?.energized) {
        motorStarts.delete(loadId);
        state.loads[loadId].state = 'apagado';
        recordEvent(events, { t_s, source: 'motor', type: 'motor.arranque-interrumpido', target: loadId, message: `Arranque interrumpido por falta de tensión en ${loadId}` });
      }
    }

    // Si el banco perdió tensión en este instante, desconectar contactores de inmediato (ESP §3, D-14)
    if (!res.bank?.energized) {
      if (state.bank.steps > 0) {
        state.bank.steps = 0;
        bankCtl.lockoutRemaining_s = bankCtl.reconnectLockout_s;
        recordEvent(events, {
          t_s, source: 'banco', type: 'banco.perdida-tension', target: model.bank.id,
          message: `Desconexión de etapas por pérdida de tensión; bloqueo de reconexión ${bankCtl.reconnectLockout_s} s`,
        });
      } else if (bankCtl.wasEnergized) {
        bankCtl.lockoutRemaining_s = bankCtl.reconnectLockout_s;
      }
      bankCtl.wasEnergized = false;
      bankCtl.pendingDir = 0;
      bankCtl.dwellElapsed_s = 0;
    }

    // P-4: si el flujo no convergió, pausar la simulación automáticamente
    if (!res.converged) {
      clock.paused = true;
      recordEvent(events, {
        t_s, source: 'sistema', type: 'flujo.no-convergente', status: 'info',
        message: `Simulación pausada automáticamente por no convergencia (${res.failureReason})`,
      });
    }

    // Producción instantánea (D-10)
    const prod = evaluateProduction(model, res, {
      requested_per_h: lastEnv?.requested_per_h ?? 0,
      cipActive: lastEnv?.cipActive ?? false,
    });

    // Diagnóstico de banco automático con tensión efectiva
    const bankDiag = evaluateAutoBankDirection(model.bank, bankCtl, res, state.bank.steps);

    // Si la condición de sobrecarga ya desapareció en este instante, reiniciar temporizador inmediatamente
    if (res.converged) {
      for (const target of Object.values(prot.targets)) {
        const br = res.branches?.[target.id];
        if (!br?.energized || !(typeof br.loading_pct === 'number' && br.loading_pct > prot.overloadAbove_pct)) {
          target.overloadElapsed_s = 0;
        }
      }
    }

    // Alarmas
    syncSystemAlarms(res);

    // Registro ligero de extremos eléctricos para verificación de retos H5
    if (res.converged) {
      const t1L = res.branches?.[model.transformer.branch]?.loading_pct;
      if (typeof t1L === 'number' && t1L > extremes.maxT1Loading_pct) extremes.maxT1Loading_pct = t1L;
      for (const n of model.nodes) {
        if (n.side !== 'BT') continue;
        const vpu = res.buses?.[n.id]?.energized ? res.buses[n.id].v_pu : null;
        if (typeof vpu === 'number' && (extremes.minBusVoltage_pu === null || vpu < extremes.minBusVoltage_pu)) {
          extremes.minBusVoltage_pu = vpu;
        }
      }
    }

    if (light) {
      lastResult = {
        ...res,
        epoch_s,
        breakers: state.breakers,
        bank: {
          ...res.bank,
          mode: bankCtl.mode,
          targetPf: bankCtl.targetPf,
          controllerMeter: bankCtl.meter,
          qStepEffective_kvar: bankDiag.qStepEff_kvar,
          qTarget_kvar: bankDiag.qTarget_kvar,
          deltaQ_kvar: bankDiag.deltaQ_kvar,
          lockoutRemaining_s: bankCtl.lockoutRemaining_s,
          dwellElapsed_s: bankCtl.dwellElapsed_s,
          pendingDir: bankCtl.pendingDir,
        },
        environment: lastEnv,
        production: prod,
      };
      return lastResult;
    }

    // Enriquecemos StepResult con campos temporales H2 (conservando el contrato H1)
    const enSum = energySummary(energy);
    const idePM00 = computeIde(enSum.meters['PM-00']?.eP_kWh ?? 0, prodTracker.actualTotal);
    const ideSUM = computeIde(enSum.meters['SUM-MT']?.eP_kWh ?? 0, prodTracker.actualTotal);

    const enriched = {
      ...res,
      epoch_s,
      isoTime: formatIsoLima(epoch_s),
      clock: {
        t_s,
        step_s: clock.step_s,
        speed: clock.speed,
        paused: clock.paused,
        duration_s: clock.duration_s,
      },
      breakers: { ...state.breakers },
      bank: {
        ...res.bank,
        mode: bankCtl.mode,
        targetPf: bankCtl.targetPf,
        controllerMeter: bankCtl.meter,
        qStepEffective_kvar: bankDiag.qStepEff_kvar,
        qTarget_kvar: bankDiag.qTarget_kvar,
        deltaQ_kvar: bankDiag.deltaQ_kvar,
        lockoutRemaining_s: bankCtl.lockoutRemaining_s,
        dwellElapsed_s: bankCtl.dwellElapsed_s,
        pendingDir: bankCtl.pendingDir,
      },
      environment: lastEnv ? { ...lastEnv } : null,
      production: {
        ...prod,
        requestedTotal: prodTracker.requestedTotal,
        actualTotal: prodTracker.actualTotal,
        unmetTotal: prodTracker.unmetTotal,
        ide_PM00_kWh_per_unit: idePM00.ide,
        ide_SUMMT_kWh_per_unit: ideSUM.ide,
        nd: {
          ...prod.nd,
          ...(idePM00.nd ? { ide_PM00_kWh_per_unit: idePM00.nd } : {}),
          ...(ideSUM.nd ? { ide_SUMMT_kWh_per_unit: ideSUM.nd } : {}),
        },
      },
      protection: {
        overloadDelay_s: prot.overloadDelay_s,
        targets: Object.fromEntries(
          Object.entries(prot.targets).map(([id, t]) => [id, { ...t }])
        ),
      },
      energy: enSum,
      alarms: alarmSnapshot(alarms),
    };

    lastResult = enriched;
    return enriched;
  }

  // ---------- cálculo de puntos de división del próximo paso (P-7) ----------
  function computeSplitPoints() {
    const t0 = clock.t_s;
    const pts = [];

    // 1. Comandos y eventos programados
    const nextCmd = nextCommandTime_s(cmdQueue, t0);
    if (Number.isFinite(nextCmd)) pts.push(nextCmd);

    // 2. Fin de arranques de motores activos
    for (const s of motorStarts.values()) {
      if (s.end_s > t0) pts.push(s.end_s);
    }

    // 3. Controlador del banco (fin de bloqueo o fin de permanencia)
    if (bankCtl.mode === 'auto' && lastResult?.bank?.energized) {
      const remLock = nextBankControllerEvent_s(bankCtl);
      if (Number.isFinite(remLock) && remLock > 0) pts.push(t0 + remLock);
      else if (bankCtl.lockoutRemaining_s === 0 && bankCtl.pendingDir === 0) {
        const diag = evaluateAutoBankDirection(model.bank, bankCtl, lastResult, state.bank.steps);
        if (diag.dir !== 0 && bankCtl.dwell_s > 0) pts.push(t0 + bankCtl.dwell_s);
      }
    }

    // 4. Protecciones temporizadas (disparo de sobrecarga en curso)
    const remProt = nextProtectionEvent_s(prot);
    if (Number.isFinite(remProt) && remProt > 0) pts.push(t0 + remProt);
    if (lastResult?.converged) {
      for (const target of Object.values(prot.targets)) {
        const br = lastResult.branches?.[target.id];
        if (br?.energized && typeof br.loading_pct === 'number' && br.loading_pct > prot.overloadAbove_pct && target.overloadElapsed_s === 0) {
          pts.push(t0 + prot.overloadDelay_s);
        }
      }
    }

    // 5. Tramos de producción solicitada
    if (profileFrom > t0 && Number.isFinite(profileFrom)) pts.push(profileFrom);
    if (productionSegments) {
      for (const seg of productionSegments) {
        if (seg.from_s > t0) { pts.push(seg.from_s); break; }
      }
    }

    // 6. Cambio de hora exacta (ventanas CIP / cambios de turno)
    if (useProfiles) {
      const epoch0 = clock.startEpoch_s + t0;
      const nextHourEpoch = (Math.floor(epoch0 / 3600) + 1) * 3600;
      pts.push(nextHourEpoch - clock.startEpoch_s);
    }

    return pts;
  }

  function nextStepTime(maxT_s = clock.duration_s) {
    return computeNextTime_s(clock, {
      maxT_s,
      splitPoints_s: computeSplitPoints(),
      inTransient: motorStarts.size > 0,
    });
  }

  // ---------- avance de un paso elemental [t0, t1] ----------
  function stepOnce(maxT_s = clock.duration_s, { force = false, light = false } = {}) {
    if ((!force && clock.paused) || clock.t_s >= maxT_s) return lastResult;

    const t0 = clock.t_s;
    const t1 = nextStepTime(maxT_s);
    const dt_s = t1 - t0;
    if (!(dt_s > 0)) return lastResult;

    // 1. Integrar energía y producción sobre [t0, t1) con el estado que rigió en ese tramo (P-4, P-7)
    integrateStep(energy, lastResult, clock.startEpoch_s + t0, dt_s);
    integrateProduction(prodTracker, lastResult.production, dt_s, lastResult.integrable);

    // 2. Avanzar el reloj entero a t1
    clock.t_s = t1;

    // 3. Avanzar controlador del banco sobre [t0, t1]
    const bankAdv = advanceBankController(model.bank, bankCtl, lastResult, state.bank.steps, dt_s);
    if (bankAdv.changed) {
      state.bank.steps = bankAdv.nextSteps;
      recordEvent(events, {
        t_s: t1,
        source: 'banco',
        type: `banco.${bankAdv.reason}`,
        target: model.bank.id,
        message: `Banco ${model.bank.id} pasa a ${bankAdv.nextSteps} etapas (${bankAdv.reason})`,
        data: { steps: bankAdv.nextSteps, qStepEff_kvar: bankAdv.diag.qStepEff_kvar },
      });
    }

    // 4. Avanzar protecciones de sobrecarga temporizadas sobre [t0, t1]
    const trips = advanceProtection(prot, lastResult, dt_s, t1);
    for (const tr of trips) {
      extremes.tripsCount += 1;
      state.breakers[tr.breaker] = 'disparado';
      recordEvent(events, {
        t_s: t1,
        source: 'proteccion',
        type: 'proteccion.disparo',
        target: tr.breaker,
        message: `Disparo por sobrecarga en ${tr.target} (${tr.loading_pct.toFixed(1).replace(".", ",")} % durante ${tr.delay_s} s) → abre ${tr.breaker}`,
        data: tr,
      });
      syncAlarm(alarms, {
        key: `${tr.breaker}:disparo`,
        target: tr.breaker,
        type: 'disparo',
        severity: 'critica',
        message: `Interruptor ${tr.breaker} disparado por sobrecarga en ${tr.target}`,
        value: tr.loading_pct,
        unit: '%',
        present: true,
        t_s: t1,
      });
    }

    // 5. Finalizar arranques de motores cuyo temporizador venció en t1
    for (const [loadId, info] of [...motorStarts.entries()]) {
      if (t1 >= info.end_s) {
        motorStarts.delete(loadId);
        if (state.loads[loadId].state === 'arranque') {
          state.loads[loadId] = { state: 'marcha', x: info.targetX };
          recordEvent(events, {
            t_s: t1,
            source: 'motor',
            type: 'motor.arranque-completado',
            target: loadId,
            message: `Fin de arranque en ${loadId}; pasa a régimen (x=${Number(info.targetX).toFixed(2).replace('.', ',')})`,
          });
        }
      }
    }

    // 6. Aplicar comandos y eventos con marca temporal ≤ t1
    for (const cmd of popDueCommands(cmdQueue, t1)) applyCommand(cmd);

    // 7. Actualizar entorno y perfiles en t1
    applyProfilesAtCurrentTime(false);

    // 8. Resolver flujo eléctrico en t1 y actualizar alarmas/métricas
    return evaluateInstant({ light });
  }

  // ---------- inicialización en t = 0 ----------
  for (const cmd of popDueCommands(cmdQueue, 0)) applyCommand(cmd);
  applyProfilesAtCurrentTime(true);
  evaluateInstant();

  // ---------- API pública de la simulación ----------
  return {
    get actions() { return actions.map(a => ({ ...a, params: { ...a.params } })); },
    get controls() { return controls.slice(); },
    get model() { return model; },
    get t_s() { return clock.t_s; },
    get paused() { return clock.paused; },
    get speed() { return clock.speed; },
    get current() { return lastResult; },
    get state() { return cloneState(state); },
    get events() { return events.items; },
    get alarms() { return alarms; },
    get energyTracker() { return energy; },
    get productionTracker() { return prodTracker; },

    /** Encola un comando para el instante `t_s` (por defecto el instante actual). */
    enqueue(cmd) {
      const t_s = Math.max(clock.t_s, Math.round(cmd.t_s ?? clock.t_s));
      actions.push({ ...cmd, t_s, params: { ...cmd.params } });
      if (t_s <= clock.t_s) {
        const ev = applyCommand({ ...cmd, t_s: clock.t_s, source: cmd.source ?? 'comando' });
        applyProfilesAtCurrentTime(false);
        evaluateInstant();
        return ev;
      }
      return enqueueCommand(cmdQueue, { ...cmd, t_s });
    },

    pause() {
      controls.push({ type:'pause', t_s:clock.t_s });
      if (!clock.paused) {
        clock.paused = true;
        recordEvent(events, { t_s: clock.t_s, source: 'sistema', type: 'sim.pausa', message: 'Simulación en pausa' });
        if (lastResult) lastResult.clock.paused = true;
      }
    },

    resume() {
      controls.push({ type:'resume', t_s:clock.t_s });
      if (clock.paused) {
        clock.paused = false;
        recordEvent(events, { t_s: clock.t_s, source: 'sistema', type: 'sim.reanudar', message: 'Simulación reanudada' });
        if (lastResult) lastResult.clock.paused = false;
      }
    },

    setSpeed(sp) {
      controls.push({ type:'setSpeed', t_s:clock.t_s, speed:sp });
      if (!ALLOWED_SPEEDS.includes(sp)) throw new Error(`Velocidad no permitida: ${sp}`);
      clock.speed = sp;
      if (lastResult) lastResult.clock.speed = sp;
    },

    setSolverOpts(nextOpts) {
      solverOpts = { ...nextOpts };
    },

    /** Ejecuta exactamente un paso elemental del motor (funciona incluso en pausa para "Paso +1"). */
    step(maxT_s = clock.duration_s) {
      controls.push({ type:'step', t_s:clock.t_s });
      const res = stepOnce(maxT_s, { force: true });
      clock.budget_s = Math.max(clock.budget_s, clock.t_s);
      return res;
    },

    /**
     * Avanza en tiempo real simulado: consume `realDt_s * speed` segundos en el presupuesto virtual
     * ejecutando pasos completos idénticos sin depender de la velocidad (garantiza T03 y T04).
     */
    advanceRealTime(realDt_s) {
      if (clock.paused || !(realDt_s > 0)) return [];
      clock.budget_s = Math.min(clock.duration_s, clock.budget_s + realDt_s * clock.speed);
      const executed = [];
      while (!clock.paused && clock.t_s < clock.duration_s) {
        const tNext = nextStepTime(clock.duration_s);
        if (tNext <= clock.budget_s + 1e-9) {
          executed.push(stepOnce(clock.duration_s));
        } else {
          break;
        }
      }
      return executed;
    },

    /** Procesamiento acelerado por lotes hasta `targetT_s` (mismo motor, sin saltar pasos). */
    runUntil(targetT_s = clock.duration_s, { onSample = null, sampleInterval_s = null, onStep = null } = {}) {
      const limit = Math.min(clock.duration_s, targetT_s);
      // La rejilla de registro se ancla en el origen virtual incluso entre lotes.
      let lastSampleT = sampleInterval_s ? Math.floor(clock.t_s / sampleInterval_s) * sampleInterval_s : -Infinity;
      if (onSample && clock.t_s === 0) {
        onSample(lastResult);
        lastSampleT = 0;
      }
      while (!clock.paused && clock.t_s < limit) {
        const prev = lastResult;
        const t0 = clock.t_s;
        const tNext = nextStepTime(limit);
        const needFull = tNext >= limit || (onSample && (!sampleInterval_s || tNext - lastSampleT >= sampleInterval_s));
        const res = stepOnce(limit, { light: !needFull });
        if (onStep) onStep(prev, t0, clock.t_s - t0);
        if (onSample && (!sampleInterval_s || res.t_s - lastSampleT >= sampleInterval_s || res.t_s === limit)) {
          onSample(res);
          lastSampleT = res.t_s;
        }
      }
      if (!lastResult?.energy) evaluateInstant({ light: false });
      clock.budget_s = Math.max(clock.budget_s, clock.t_s);
      return lastResult;
    },

    /** Resumen completo del estado acumulado al instante actual. */
    summary() {
      const en = energySummary(energy);
      const pm00 = en.meters['PM-00'];
      const sumMt = en.meters['SUM-MT'];
      const idePM00 = computeIde(pm00?.eP_kWh ?? 0, prodTracker.actualTotal);
      const ideSUM = computeIde(sumMt?.eP_kWh ?? 0, prodTracker.actualTotal);
      return {
        t_s: clock.t_s,
        isoTime: formatIsoLima(clock.startEpoch_s + clock.t_s),
        dayInfo: limaParts(clock.startEpoch_s + clock.t_s),
        paused: clock.paused,
        seed,
        step_s: clock.step_s,
        profileMode,
        energy: en,
        production: {
          ...prodTracker,
          ide_PM00_kWh_per_unit: idePM00.ide,
          ide_SUMMT_kWh_per_unit: ideSUM.ide,
          nd: {
            ...(idePM00.nd ? { ide_PM00_kWh_per_unit: idePM00.nd } : {}),
            ...(ideSUM.nd ? { ide_SUMMT_kWh_per_unit: ideSUM.nd } : {}),
          },
        },
        alarms: alarmSnapshot(alarms),
        alarmTransitions: alarms.transitions.map((x) => ({ ...x })),
        eventCount: events.items.length,
        extremes: { ...extremes },
        lastResult,
      };
    },
  };
}
