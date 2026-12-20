// EnerLab Industrial — cola de comandos y eventos programados con marca temporal (PLAN §6.4, P-7).
// Módulo puro. Los comandos se ordenan por (t_s, orden de inserción) y nunca consumen aleatoriedad.

export const COMMAND_TYPES = Object.freeze([
  'breaker.open',
  'breaker.close',
  'breaker.reset',
  'load.start',
  'load.stop',
  'load.set',
  'bank.mode',
  'bank.steps',
  'alarm.ack',
  'production.request',
  'sim.speed',
  'grid.voltage',
  'grid.interruption',
  'grid.restore',
]);

export function createCommandQueue(initialItems = []) {
  const q = { seq: 0, pending: [], history: [] };
  for (const item of initialItems) enqueueCommand(q, item);
  return q;
}

/** Inserta un comando o evento programado en la cola ordenada por t_s. */
export function enqueueCommand(queue, { t_s, type, target = null, params = {}, source = 'comando' }) {
  const cmd = {
    id: ++queue.seq,
    t_s: Math.max(0, Math.round(t_s)),
    type,
    target,
    params: params ?? {},
    source,
  };
  queue.pending.push(cmd);
  queue.pending.sort((a, b) => a.t_s - b.t_s || a.id - b.id);
  return cmd;
}

/** Extrae todos los comandos cuyo instante efectivo sea ≤ t_s (en orden determinista). */
export function popDueCommands(queue, t_s) {
  const due = [];
  while (queue.pending.length > 0 && queue.pending[0].t_s <= t_s) {
    const cmd = queue.pending.shift();
    queue.history.push(cmd);
    due.push(cmd);
  }
  return due;
}

/** Instante del próximo comando pendiente (> t_s), o Infinity si no hay ninguno. */
export function nextCommandTime_s(queue, t_s) {
  for (const c of queue.pending) {
    if (c.t_s > t_s) return c.t_s;
  }
  return Infinity;
}
