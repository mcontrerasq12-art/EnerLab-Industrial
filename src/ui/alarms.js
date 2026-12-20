// EnerLab Industrial — vista de Alarmas, disparos, rearme y bitácora de eventos (H3, A01).
// Reconocer una alarma jamás borra la condición subyacente; el rearme de disparo es separado.

import { formatDateTimeLima } from '../format/datetime.js';
import { ALARM_STATE_LABELS, BREAKER_LABELS, SEVERITY_LABELS } from '../format/labels.js';
import { alarmBadgeClass, esc } from './ui-helpers.js';

export function renderAlarmsView({ snapshot, summary, lastNotice = null }) {
  if (!snapshot || !summary) return `<div class="card">Cargando alarmas y eventos…</div>`;

  const startEpoch = snapshot.epoch_s - snapshot.t_s;
  const allAlarms = [...(summary.alarmAll ?? [])].reverse();
  const trippedBreakers = Object.entries(snapshot.breakers).filter(([, st]) => st === 'disparado');
  const recentEvents = [...(summary.events ?? [])].reverse();

  const alarmRows =
    allAlarms.length === 0
      ? `<tr><td colspan="7" class="muted">No se han registrado alarmas durante esta sesión.</td></tr>`
      : allAlarms
          .map((a) => {
            const cls = alarmBadgeClass(a.state, a.severity);
            return `<tr>
              <td class="num text-xs">${formatDateTimeLima(startEpoch + a.activatedAt_s)}</td>
              <td><strong>${esc(a.target)}</strong></td>
              <td><span class="badge ${cls}">${esc(SEVERITY_LABELS[a.severity] ?? a.severity)}</span></td>
              <td>${esc(a.message)}</td>
              <td><span class="badge ${a.state === 'normal' ? 'badge-off' : a.state === 'reconocida' ? 'badge-warn' : 'badge-danger'}">${esc(ALARM_STATE_LABELS[a.state] ?? a.state)}</span></td>
              <td class="text-xs">${a.acknowledged ? `Sí (${formatDateTimeLima(startEpoch + a.acknowledgedAt_s)})` : 'Pendiente'}</td>
              <td>
                <button type="button" class="btn btn-sm" data-action="alarm-ack" data-alarm-id="${a.id}" ${a.acknowledged ? 'disabled' : ''}>Reconocer</button>
              </td>
            </tr>`;
          })
          .join('');

  const tripCards =
    trippedBreakers.length === 0
      ? `<p class="text-sm muted" style="margin:4px 0">Ningún interruptor en estado disparado.</p>`
      : trippedBreakers
          .map(
            ([id, st]) => `<div class="notice notice-danger mt-1 flex-between">
              <div>
                <strong>${esc(id)} — ${esc(BREAKER_LABELS[st])}</strong>
                <div class="text-xs">Reduzca la carga aguas abajo antes de ejecutar el rearme manual; luego cierre el interruptor.</div>
              </div>
              <div class="flex-row">
                <button type="button" class="btn btn-sm btn-warn" data-action="breaker-reset" data-target="${esc(id)}">Rearmar ${esc(id)}</button>
                <button type="button" class="btn btn-sm btn-ok" data-action="breaker-close" data-target="${esc(id)}">Cerrar ${esc(id)}</button>
              </div>
            </div>`
          )
          .join('');

  const eventRows =
    recentEvents.length === 0
      ? `<tr><td colspan="5" class="muted">Sin eventos registrados todavía.</td></tr>`
      : recentEvents
          .slice(0, 60)
          .map(
            (ev) => `<tr>
              <td class="num text-xs">${formatDateTimeLima(startEpoch + ev.t_s)}</td>
              <td class="text-xs">${esc(ev.source)}</td>
              <td class="text-xs"><code>${esc(ev.type)}</code></td>
              <td>${esc(ev.target ?? '—')}</td>
              <td>${esc(ev.message)} ${ev.status === 'rechazado' ? '<span class="badge badge-danger">Rechazado</span>' : ''}</td>
            </tr>`
          )
          .join('');

  return `
    <div class="view-header">
      <div>
        <h1>Alarmas, disparos y eventos</h1>
        <p>Ciclo de vida de alarmas (Activa → Reconocida → Normal). Reconocer una alarma no elimina la condición física que la originó.</p>
      </div>
      <div class="flex-row">
        <span class="badge ${summary.alarms.activeCount > 0 ? 'badge-danger' : 'badge-ok'}">${summary.alarms.activeCount} activas</span>
        <button type="button" class="btn btn-sm btn-primary" data-action="alarm-ack-all" ${summary.alarms.unacknowledgedCount === 0 ? 'disabled' : ''}>Reconocer todas (${summary.alarms.unacknowledgedCount})</button>
      </div>
    </div>

    ${lastNotice ? `<div class="notice ${lastNotice.status === 'rechazado' ? 'notice-danger' : 'notice-info'} mb-2" role="status">${esc(lastNotice.message)}</div>` : ''}

    <section class="card mb-2">
      <h2 class="card-title"><span>Interruptores disparados por protección</span><span class="text-xs muted">Rearme y cierre separados (A01)</span></h2>
      ${tripCards}
    </section>

    <section class="card mb-2" aria-live="polite">
      <h2 class="card-title"><span>Registro de alarmas</span><span class="text-xs muted">${allAlarms.length} registradas</span></h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Fecha/hora virtual</th>
              <th>Activo</th>
              <th>Severidad</th>
              <th>Condición</th>
              <th>Estado</th>
              <th>Reconocimiento</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>${alarmRows}</tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <h2 class="card-title"><span>Bitácora cronológica de eventos</span><span class="text-xs muted">Últimos ${Math.min(60, recentEvents.length)} de ${recentEvents.length}</span></h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Fecha/hora virtual</th>
              <th>Origen</th>
              <th>Tipo</th>
              <th>Destino</th>
              <th>Detalle</th>
            </tr>
          </thead>
          <tbody>${eventRows}</tbody>
        </table>
      </div>
    </section>
  `;
}
