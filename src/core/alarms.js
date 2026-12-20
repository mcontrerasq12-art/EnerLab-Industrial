// EnerLab Industrial — gestión y ciclo de vida de alarmas (ESP §4, §7 A01).
// Módulo puro. Estados: 'activa' → 'reconocida' (condición sigue) → 'normal'.
// Reconocer una alarma jamás borra ni oculta la condición subyacente.

export function createAlarmManager() {
  return {
    seq: 0,
    activeByKey: new Map(), // key -> alarm object (en estado 'activa' o 'reconocida')
    all: [], // todas las instancias creadas (activas e históricas)
    transitions: [], // secuencia cronológica de transiciones para auditoría (A01)
  };
}

function logTransition(mgr, alarm, state, t_s, note = '') {
  mgr.transitions.push({
    t_s,
    alarmId: alarm.id,
    key: alarm.key,
    target: alarm.target,
    type: alarm.type,
    state,
    acknowledged: alarm.acknowledged,
    note,
  });
}

/**
 * Sincroniza una condición de alarma en el instante `t_s`.
 * - Si `present` es true y no estaba abierta → crea alarma en estado 'activa'.
 * - Si `present` es true y estaba abierta ('activa' o 'reconocida') → conserva estado y actualiza lectura.
 * - Si `present` es false y estaba abierta → transita a 'normal' (conservando `acknowledged`).
 */
export function syncAlarm(mgr, { key, target, type, severity, message, value = null, unit = '', present, t_s }) {
  const existing = mgr.activeByKey.get(key);
  if (present) {
    if (!existing) {
      const alarm = {
        id: ++mgr.seq,
        key,
        target,
        type,
        severity, // 'info' | 'aviso' | 'critica'
        message,
        value,
        unit,
        state: 'activa',
        conditionPresent: true,
        acknowledged: false,
        activatedAt_s: t_s,
        acknowledgedAt_s: null,
        returnedAt_s: null,
      };
      mgr.activeByKey.set(key, alarm);
      mgr.all.push(alarm);
      logTransition(mgr, alarm, 'activa', t_s, message);
      return alarm;
    }
    existing.value = value;
    existing.message = message;
    existing.severity = severity;
    return existing;
  }

  if (existing) {
    existing.conditionPresent = false;
    existing.state = 'normal';
    existing.returnedAt_s = t_s;
    mgr.activeByKey.delete(key);
    logTransition(mgr, existing, 'normal', t_s, 'Retorno a normal');
    return existing;
  }
  return null;
}

/**
 * Reconoce una alarma por ID numérico, por `key` o todas con `'*'`.
 * Reconocer NO borra la condición: si sigue activa, pasa de 'activa' a 'reconocida'.
 * @returns {{ ok: boolean, count: number }}
 */
export function acknowledgeAlarm(mgr, targetIdOrKey, t_s) {
  let matches = [];
  if (targetIdOrKey === '*' || targetIdOrKey === null || targetIdOrKey === undefined) {
    matches = mgr.all.filter((a) => !a.acknowledged);
  } else if (typeof targetIdOrKey === 'number') {
    matches = mgr.all.filter((a) => a.id === targetIdOrKey);
  } else {
    matches = mgr.all.filter((a) => a.key === targetIdOrKey && !a.acknowledged);
    if (matches.length === 0) matches = mgr.all.filter((a) => a.target === targetIdOrKey && !a.acknowledged);
  }

  let count = 0;
  for (const a of matches) {
    if (a.acknowledged) continue;
    a.acknowledged = true;
    a.acknowledgedAt_s = t_s;
    if (a.conditionPresent) {
      a.state = 'reconocida';
      logTransition(mgr, a, 'reconocida', t_s, 'Alarma reconocida (condición vigente)');
    } else {
      logTransition(mgr, a, 'normal', t_s, 'Alarma normalizada reconocida');
    }
    count++;
  }
  return { ok: count > 0, count };
}

/** Instantánea serializable del estado de alarmas. */
export function alarmSnapshot(mgr) {
  const active = [...mgr.activeByKey.values()].map((a) => ({ ...a }));
  return {
    activeCount: active.length,
    unacknowledgedCount: active.filter((a) => !a.acknowledged).length,
    active,
    totalCreated: mgr.all.length,
  };
}
