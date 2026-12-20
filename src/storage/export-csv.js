// EnerLab Industrial — exportación CSV regional (ESP §5, PLAN §6.6, X01).
// UTF-8 con BOM, separador ';', coma decimal, SIN separador de miles, fecha DD/MM/AAAA, hora HH:mm:ss 24 h.

import { formatDateLima, formatTimeLima } from '../format/datetime.js';

export const UTF8_BOM = '\uFEFF';

function csvNumber(val, decimals = 3) {
  if (val === null || val === undefined || typeof val !== 'number' || !Number.isFinite(val)) return 'N/D';
  return val.toFixed(decimals).replace('.', ',');
}

function csvEscape(str) {
  const raw = String(str ?? '').replace(/[\r\n]+/g, ' ');
  const s = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
  if (s.includes(';') || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Genera nombre de archivo sin datos personales por defecto (X01). */
export function buildExportFilename(plantId, tag, ext, dateStr = null) {
  const d = dateStr ?? new Date().toISOString().slice(0, 10);
  return `enerlab_${plantId}_${d}_${tag}.${ext}`;
}

/**
 * Construye el texto CSV (UTF-8 con BOM) a partir de filas muestreadas u horarias/diarias.
 * @param {object} opts { meta, columns:[{label,unit,decimals,get}], rows, includeMetadata=true }
 */
export function buildHistoryCSV({ meta, columns, rows, includeMetadata = true }) {
  const lines = [];
  if (includeMetadata && meta) {
    meta = Object.fromEntries(Object.entries(meta).map(([key,value]) =>
      [key, String(value ?? '').replace(/[;\r\n"\t]/g, '_')]));
    lines.push(`# EnerLab Industrial - Electricidad Industrial TECSUP`);
    lines.push(`# Planta: ${meta.plantId}; Config: ${meta.configVersion} (${meta.configHash}); Motor: ${meta.engineVersion}`);
    lines.push(`# Escenario: ${meta.scenarioId ?? 'personalizado'}; Semilla: ${meta.seed}; Intervalo [s]: ${meta.interval_s}; Intervalo efectivo [s]: ${meta.effective ?? meta.interval_s}; ${meta.origin}; Tiempo alcanzado [s]: ${meta.observed_s}; Sin reducción; Reloj: virtual (-05:00)`);
  }

  const header = [
    'Fecha [DD/MM/AAAA]',
    'Hora virtual [HH:mm:ss]',
    't [s]',
    ...columns.map((c) => csvEscape(c.unit ? `${c.label} [${c.unit}]` : c.label)),
  ];
  lines.push(header.join(';'));

  for (const row of rows) {
    const epoch = row.epoch_s ?? row.startEpoch_s;
    const tVal = row.t_s ?? (meta?.startEpoch_s !== undefined ? epoch - meta.startEpoch_s : 0);
    const cells = [
      formatDateLima(epoch),
      formatTimeLima(epoch),
      String(tVal),
      ...columns.map((c) => {
        const v = c.get(row);
        if (c.type === 'text') return csvEscape(v ?? 'N/D');
        return csvNumber(v, c.decimals ?? 2);
      }),
    ];
    lines.push(cells.join(';'));
  }

  return UTF8_BOM + lines.join('\r\n') + '\r\n';
}
