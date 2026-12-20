// EnerLab Industrial — registro reproducible de eventos de simulación (H2). Módulo puro.

export function createEventLog() {
  return { seq: 0, items: [] };
}

/** Añade un evento con marca temporal entera `t_s`, origen y detalle. */
export function recordEvent(log, { t_s, source, type, target = null, status = 'aplicado', message = '', data = null }) {
  const entry = {
    seq: ++log.seq,
    t_s,
    source, // 'comando' | 'escenario' | 'proteccion' | 'banco' | 'motor' | 'sistema'
    type,
    target,
    status, // 'aplicado' | 'rechazado' | 'info'
    message,
    data,
  };
  log.items.push(entry);
  return entry;
}
