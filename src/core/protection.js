// EnerLab Industrial — protecciones de sobrecarga temporizadas y selectividad ideal (P-2, P-6, D-12).
// Módulo puro. No dispara instantáneamente al superar 100 %: aplica retardo configurable y rearme separado.

import { idealCase } from './ideal.js';

/** Crea el estado interno de temporizadores de protección para T1 y cada alimentador. */
export function createProtectionState(model) {
  const targets = {};
  // Alimentadores: cada uno tiene su límite iMax_A (P-6) y su interruptor Q-A0x
  for (const br of model.branches) {
    if (br.kind === 'alimentador') {
      targets[br.id] = {
        id: br.id,
        kind: 'alimentador',
        breaker: br.breaker,
        overloadElapsed_s: 0,
        tripped: false,
        trippedAt_s: null,
        tripLoading_pct: null,
      };
    }
  }
  // Transformador T1: protegido aguas abajo por Q-BT (selectividad ideal simplificada, D-12)
  const btLink = model.branches.find((b) => b.from === model.transformer.to && b.breaker);
  targets[model.transformer.id] = {
    id: model.transformer.id,
    kind: 'transformador',
    breaker: btLink ? btLink.breaker : 'Q-BT',
    overloadElapsed_s: 0,
    tripped: false,
    trippedAt_s: null,
    tripLoading_pct: null,
  };
  return {
    overloadAbove_pct: model.limits.overloadAbove_pct ?? 100,
    warn_pct: model.limits.warn_pct ?? 90,
    overloadDelay_s: model.limits.overloadDelay_s ?? 300,
    targets,
  };
}

/**
 * Tiempo mínimo restante [s] hasta el próximo disparo de sobrecarga activo,
 * para dividir el paso eléctrico en el instante exacto de actuación (P-7).
 */
export function nextProtectionEvent_s(protState) {
  let minRem = Infinity;
  for (const t of Object.values(protState.targets)) {
    if (t.overloadElapsed_s > 0 && !t.tripped) {
      const rem = protState.overloadDelay_s - t.overloadElapsed_s;
      if (rem >= 0 && rem < minRem) minRem = rem;
    }
  }
  return minRem;
}

/**
 * Actualiza temporizadores de sobrecarga sobre `dt_s` a partir de `stepResult`.
 * Selectividad ideal: si un alimentador dispara en este paso, no se dispara simultáneamente Q-BT
 * por la misma corriente si ambos cumplieran en el mismo instante (prioridad aguas abajo).
 *
 * @returns {Array<{target:string, breaker:string, loading_pct:number, delay_s:number}>} disparos producidos
 */
export function advanceProtection(protState, stepResult, dt_s, tNow_s) {
  const trips = [];
  if (!stepResult.converged) return trips;

  // Primero evaluamos alimentadores (aguas abajo) y luego el transformador T1 (aguas arriba)
  const ordered = [
    ...Object.values(protState.targets).filter((t) => t.kind === 'alimentador'),
    ...Object.values(protState.targets).filter((t) => t.kind === 'transformador'),
  ];

  let feederTrippedNow = false;
  for (const t of ordered) {
    const br = stepResult.branches?.[t.id];
    const overloaded = Boolean(br && br.energized && typeof br.loading_pct === 'number' && br.loading_pct > protState.overloadAbove_pct);

    if (!overloaded) {
      t.overloadElapsed_s = 0;
      continue;
    }

    t.overloadElapsed_s += dt_s;
    if (t.overloadElapsed_s >= protState.overloadDelay_s) {
      // Selectividad ideal: si ya disparó un alimentador en este mismo instante, damos paso a la nueva red antes de disparar T1
      if (t.kind === 'transformador' && feederTrippedNow) {
        t.overloadElapsed_s = Math.max(0, protState.overloadDelay_s - 1);
        continue;
      }
      t.tripped = true;
      t.trippedAt_s = tNow_s;
      t.tripLoading_pct = br.loading_pct;
      t.overloadElapsed_s = 0;
      if (t.kind === 'alimentador') feederTrippedNow = true;
      trips.push({
        target: t.id,
        breaker: t.breaker,
        loading_pct: br.loading_pct,
        delay_s: protState.overloadDelay_s,
      });
    }
  }
  return trips;
}

/**
 * Verifica si un interruptor disparado puede rearmarse (`breaker.reset`, A01).
 * Comprueba la carga prospectiva conectada aguas abajo (a tensión nominal):
 * si la condición de sobrecarga (> overloadAbove_pct) persiste en los equipos
 * todavía comandados en marcha/arranque, el rearme se RECHAZA.
 */
export function evaluateBreakerReset(model, protState, simState, breakerId) {
  if (simState.breakers[breakerId] !== 'disparado') {
    return { allowed: false, reason: 'no-disparado', prospectiveLoading_pct: null };
  }

  // Buscamos el objetivo protegido asociado a este interruptor
  const target = Object.values(protState.targets).find((t) => t.breaker === breakerId);
  if (!target) {
    return { allowed: true, reason: null, prospectiveLoading_pct: 0 };
  }

  // Construimos un estado de prueba con ese interruptor cerrado (conservando el resto de mandos)
  const testState = {
    grid: { ...simState.grid },
    breakers: { ...simState.breakers, [breakerId]: 'cerrado' },
    loads: simState.loads,
    bank: { ...simState.bank },
  };
  const ideal = idealCase(model, testState);

  let prospectiveLoading_pct = 0;
  if (target.kind === 'alimentador') {
    const br = model.branchById.get(target.id);
    const f = ideal.feeders[target.id];
    prospectiveLoading_pct = f ? (100 * f.i_A) / br.iMax_A : 0;
  } else if (target.kind === 'transformador') {
    prospectiveLoading_pct = ideal.loading_pct;
  }

  if (prospectiveLoading_pct > protState.overloadAbove_pct) {
    return {
      allowed: false,
      reason: 'condicion-persiste',
      prospectiveLoading_pct,
    };
  }
  return { allowed: true, reason: null, prospectiveLoading_pct };
}

/** Marca el rearme aceptado en el estado de protección. */
export function clearProtectionTrip(protState, breakerId) {
  for (const t of Object.values(protState.targets)) {
    if (t.breaker === breakerId) {
      t.tripped = false;
      t.overloadElapsed_s = 0;
    }
  }
}
