// EnerLab Industrial — importación segura y validada de archivos JSON de escenarios e históricos (X01).
// Nunca ejecuta código de los JSON; valida esquema, rangos, referencias y capacidades (U03).

import { shareScenario } from './export-json.js';
import { validateTariff } from '../core/tariff.js';
import { validateScenario } from '../core/validation.js';

/** Parsea e importa un escenario JSON desde texto. */
export function importScenarioText(rawText, model) {
  let obj;
  try {
    obj = JSON.parse(rawText);
  } catch (err) {
    return { ok: false, scenario: null, errors: [{ path: '$', message: `JSON mal formado: ${err.message}` }] };
  }
  const v = validateScenario(obj, model);
  if (!v.ok) return { ok: false, scenario: null, errors: v.errors, warnings: v.warnings };
  if (obj.tariff !== undefined) {
    const check = validateTariff(obj.tariff);
    if (!check.ok) return { ok:false, scenario:null, errors:check.errors };
  }
  return { ok: true, scenario: shareScenario(obj), errors: [], warnings: v.warnings };
}

/** Valida un archivo JSON de exportación histórica frente a export.schema.json. */
export function validateExportJSON(obj) {
  const errors = [];
  const err = (path, message) => errors.push({ path, message });
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    err('$', 'debe ser un objeto JSON');
    return { ok: false, errors };
  }
  const req = ['schemaVersion', 'engineVersion', 'plantId', 'configHash', 'seed', 'start', 'interval_s', 'clock', 'columns', 'rows'];
  for (const k of req) if (!(k in obj)) err(`$.${k}`, 'campo obligatorio ausente');
  if (obj.clock !== 'virtual') err('$.clock', 'debe ser "virtual"');
  if (typeof obj.interval_s !== 'number' || obj.interval_s < 1) err('$.interval_s', 'debe ser entero ≥ 1');
  if (!Array.isArray(obj.columns) || obj.columns.length === 0) err('$.columns', 'debe ser arreglo no vacío');
  if (!Array.isArray(obj.rows)) err('$.rows', 'debe ser arreglo');
  else if (Array.isArray(obj.columns)) {
    for (let i = 0; i < obj.rows.length; i++) {
      const r = obj.rows[i];
      if (!Number.isInteger(r?.t_s)) err(`$.rows[${i}].t_s`, 'debe ser entero');
      if (!Array.isArray(r?.values) || r.values.length !== obj.columns.length) {
        err(`$.rows[${i}].values`, 'longitud distinta al número de columnas');
        break;
      }
    }
  }
  if (obj.includesPersonalData === true) err('$.includesPersonalData', 'por defecto debe ser false');
  return { ok: errors.length === 0, errors };
}

export function importExportText(rawText) {
  let obj;
  try {
    obj = JSON.parse(rawText);
  } catch (err) {
    return { ok: false, data: null, errors: [{ path: '$', message: `JSON mal formado: ${err.message}` }] };
  }
  const v = validateExportJSON(obj);
  return v.ok ? { ok: true, data: obj, errors: [] } : { ok: false, data: null, errors: v.errors };
}
