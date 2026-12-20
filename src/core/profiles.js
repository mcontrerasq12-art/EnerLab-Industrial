// EnerLab Industrial — entorno exógeno determinista y perfiles horarios provisionales de la planta láctea (I-10, D-11).

// Cada equipo tiene perfil propio; ningún proceso usa un multiplicador universal.

import { limaParts } from './clock.js';
import { smoothNoise } from './random.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Ventanas CIP provisionales por tipo de día [horaInicio, horaFin) en horario virtual -05:00. */
export const DEFAULT_CIP_WINDOWS = Object.freeze({
  laborable: Object.freeze([[6, 7], [14, 15], [22, 23]]),
  sabado: Object.freeze([[14, 15]]),
  domingo: Object.freeze([]),
});

/** Turno actual según la hora virtual. */
export function shiftOf(model, hour) {
  for (const sh of model.shifts) {
    const h0 = Number(sh.start.split(':')[0]);
    const h1 = Number(sh.end.split(':')[0]);
    if (hour >= h0 && hour < h1) return sh.id;
  }
  return model.shifts[0]?.id ?? 'turno-1';
}

/** Temperatura ambiente determinista [°C] (ciclo diurno + variación correlacionada suave). */
export function ambientTemp_C(seed, epoch_s, envCfg = null) {
  const p = limaParts(epoch_s);
  const hourF = p.secOfDay / 3600;
  const mean = envCfg?.tempMean_C ?? 22;
  const amp = envCfg?.tempAmp_C ?? 5;
  const minHour = envCfg?.tempMinHour ?? 5;
  const driftAmp = envCfg?.tempDrift_C ?? 1.5;
  // Por defecto (láctea): mínimo ~17 °C a las 05:00, máximo ~27 °C a las 15:00
  const base = mean - amp * Math.cos((2 * Math.PI * (hourF - minHour)) / 24);
  const drift = driftAmp * smoothNoise(seed, 'env:temp', epoch_s, 3600);
  return base + drift;
}

/** Indica si el instante virtual cae en una ventana de limpieza CIP programada. */
export function isCipWindow(epoch_s, cipWindows = DEFAULT_CIP_WINDOWS) {
  const p = limaParts(epoch_s);
  const wins = cipWindows[p.dayType] ?? [];
  return wins.some(([h0, h1]) => p.hour >= h0 && p.hour < h1);
}

/**
 * Producción solicitada [L/h] para el instante `t_s`:
 * 1) Si existe una orden manual vigente (`manualRate_per_h != null`), se respeta.
 * 2) Si el escenario define tramos `requestedProduction`, se usa el tramo vigente.
 * 3) En caso contrario, se aplica el perfil provisional por turno y tipo de día.
 */
export function requestedProductionRate(model, epoch_s, t_s, { segments = null, manualRate_per_h = null } = {}) {
  const cap = model.production?.capacity_per_h ?? 10000;
  if (manualRate_per_h !== null && manualRate_per_h !== undefined) return clamp(manualRate_per_h, 0, cap);
  if (Array.isArray(segments) && segments.length > 0) {
    let rate = segments[0].rate_per_h;
    for (const seg of segments) {
      if (seg.from_s <= t_s) rate = seg.rate_per_h;
      else break;
    }
    return clamp(rate, 0, cap);
  }
  const p = limaParts(epoch_s);
  const sched = model.profile?.schedule?.[p.dayType];
  if (Array.isArray(sched) && sched.length > 0) {
    for (const slot of sched) {
      if (p.hour >= slot.fromHour && p.hour < slot.toHour) return clamp(slot.rate_per_h, 0, cap);
    }
    return clamp(sched[sched.length - 1].rate_per_h, 0, cap);
  }
  if (p.dayType === 'domingo') return 0;
  if (p.dayType === 'sabado') {
    if (p.hour < 16) return 6500;
    return 4000;
  }
  // Laborable (lun–vie)
  if (p.hour < 8) return 7500; // Turno 1
  if (p.hour < 16) return 9500; // Turno 2
  return 8500; // Turno 3
}

/** Evalúa el estado ambiental y operativo exógeno en `epoch_s`. */
export function evaluateEnvironment(model, seed, epoch_s, t_s, opts = {}) {
  const parts = limaParts(epoch_s);
  const temp_C = ambientTemp_C(seed, epoch_s, model.environment);
  const effectiveWindows = opts.cipWindows ?? model.profile?.stopWindows ?? DEFAULT_CIP_WINDOWS;
  const cipActive = opts.disableCip ? false : isCipWindow(epoch_s, effectiveWindows);
  const requested_per_h = requestedProductionRate(model, epoch_s, t_s, opts);
  const shift = shiftOf(model, parts.hour);
  const profileMode = opts.profileMode === 'realista' ? 'realista' : 'referencia';

  // En modo 'realista', calculamos una rampa progresiva de carga mecánica (~10 min)
  // alrededor de cambios de turno/parada sin alterar arranques, disparos ni maniobras reales.
  let loadProdRatio = null;
  if (profileMode === 'realista') {
    const cap = model.production?.capacity_per_h ?? 10000;
    const RAMP_S = 600;
    const rawCur = cipActive ? 0 : clamp(requested_per_h / cap, 0, 1);
    const secInHour = parts.secOfDay % 3600;
    if (secInHour < RAMP_S) {
      const prevEpoch = epoch_s - 3600;
      const prevT = Math.max(0, t_s - 3600);
      const prevCip = opts.disableCip ? false : isCipWindow(prevEpoch, effectiveWindows);
      const prevReq = requestedProductionRate(model, prevEpoch, prevT, opts);
      const rawPrev = prevCip ? 0 : clamp(prevReq / cap, 0, 1);
      const alpha = 0.5 * (1 - Math.cos((Math.PI * secInHour) / RAMP_S));
      loadProdRatio = rawPrev + (rawCur - rawPrev) * alpha;
    } else {
      loadProdRatio = rawCur;
    }
  }

  return {
    epoch_s,
    t_s,
    dayType: parts.dayType,
    shift,
    hour: parts.hour,
    temp_C,
    cipActive,
    stopLabel: model.profile?.stopLabel ?? 'Limpieza CIP',
    requested_per_h,
    profileMode,
    loadProdRatio,
  };
}

/** Evaluador genérico parametrizado por planta (H5: cervecera, cementera, minera, textil). */
function computeParameterizedSetpoint(spec, { load, idx, n, prodRatio, th, env, noise }) {
  const kind = spec.kind ?? 'production';
  if (load.kind === 'agregada' || kind === 'auxiliary') {
    const activeBase = spec.activeBase ?? 0.6;
    const stopAct = spec.stopActivity ?? 0.5;
    const idleAct = spec.idleActivity ?? 0.2;
    const activity = prodRatio > 0 ? activeBase + (1 - activeBase) * prodRatio : env.cipActive ? stopAct : idleAct;
    const u = clamp((spec.uBase ?? 0.42) + (spec.uAct ?? 0.34) * activity + (spec.uTemp ?? 0.14) * th + 0.05 * noise, spec.uMin ?? 0.3, spec.uMax ?? 0.96);
    return { state: 'marcha', u };
  }
  if (kind === 'cooling') {
    const minUnits = spec.minUnits ?? Math.min(2, n);
    const heatDemand = (spec.baseDemand ?? 0.36) + (spec.tempWeight ?? 0.28) * th + (spec.prodWeight ?? 0.34) * prodRatio;
    const minForProd = prodRatio > 0 ? Math.ceil(prodRatio * n) : minUnits;
    const needed = clamp(Math.max(minForProd, Math.ceil(heatDemand * n)), minUnits, n);
    const on = idx < needed;
    const period = spec.cyclePeriod_s ?? 1800;
    const cycle = (spec.cycleAmp ?? 0.08) * Math.sin((2 * Math.PI * (env.epoch_s + idx * 450)) / period);
    const x = on ? clamp((spec.xBase ?? 0.68) + (spec.xTemp ?? 0.16) * th + (spec.xProd ?? 0.14) * prodRatio + cycle + 0.04 * noise, spec.xMin ?? 0.4, spec.xMax ?? 0.96) : 1;
    return { state: on ? 'marcha' : 'apagado', x };
  }
  if (kind === 'continuous') {
    // Cargas críticas de continuidad operativa (p. ej. ventilación interior mina o drenaje)
    const minUnits = spec.minUnits ?? Math.max(1, Math.ceil(n * 0.5));
    const needed = prodRatio > 0 ? clamp(Math.max(minUnits, Math.ceil(prodRatio * n)), minUnits, n) : minUnits;
    const on = idx < needed;
    const exp = spec.affinity ? (spec.affinityExp ?? 2.4) : 1;
    const mod = prodRatio > 0 ? Math.pow(prodRatio, exp) : 0;
    const cycle = (spec.cycleAmp ?? 0.05) * Math.sin((2 * Math.PI * (env.epoch_s + idx * 600)) / (spec.cyclePeriod_s ?? 2400));
    const x = on ? clamp((spec.xIdle ?? 0.58) + (spec.xSpan ?? 0.32) * mod + (spec.xTemp ?? 0.05) * th + cycle + 0.04 * noise, spec.xMin ?? 0.45, spec.xMax ?? 0.96) : 1;
    return { state: on ? 'marcha' : 'apagado', x };
  }
  if (kind === 'batch') {
    // Proceso por lotes (p. ej. molienda de malta, tintorería o ensacado cíclico)
    const needed = prodRatio > 0 ? clamp(Math.ceil(prodRatio * n), 1, n) : 0;
    const on = idx < needed;
    const period = spec.cyclePeriod_s ?? 3600;
    const wave = 0.5 * (1 + Math.sin((2 * Math.PI * (env.epoch_s + idx * (spec.phaseOffset_s ?? 700))) / period));
    const x = on ? clamp((spec.xBase ?? 0.58) + (spec.xProd ?? 0.18) * prodRatio + (spec.xWave ?? 0.16) * wave + 0.04 * noise, spec.xMin ?? 0.35, spec.xMax ?? 0.96) : 1;
    return { state: on ? 'marcha' : 'apagado', x };
  }
  if (kind === 'air') {
    const minUnits = spec.minUnits ?? 1;
    const needed = prodRatio > (spec.secondThreshold ?? 0.5) ? n : minUnits;
    const on = idx < needed;
    const duty = (spec.dutyAmp ?? 0.13) * Math.sin((2 * Math.PI * (env.epoch_s + idx * 300)) / (spec.cyclePeriod_s ?? 900));
    const baseX = prodRatio > 0 ? (spec.xBase ?? 0.60) + (spec.xProd ?? 0.24) * prodRatio : (spec.xIdle ?? 0.35);
    const x = on ? clamp(baseX + duty + 0.05 * noise, spec.xMin ?? 0.25, spec.xMax ?? 0.95) : 1;
    return { state: on ? 'marcha' : 'apagado', x };
  }
  if (kind === 'stop-only') {
    const on = env.cipActive;
    const x = on ? clamp((spec.xBase ?? 0.85) + 0.05 * noise, spec.xMin ?? 0.70, spec.xMax ?? 0.96) : 1;
    return { state: on ? 'marcha' : 'apagado', x };
  }
  if (kind === 'ventilation') {
    const minUnits = spec.minUnits ?? Math.min(2, n);
    const activity = env.cipActive ? (spec.stopActivity ?? 0.5) : prodRatio;
    const needed = clamp(Math.round(minUnits + (n - minUnits) * (0.45 * th + 0.55 * activity)), minUnits, n);
    const on = idx < needed;
    const exp = spec.affinity ? (spec.affinityExp ?? 2.2) : 1;
    const x = on ? clamp((spec.xBase ?? 0.54) + (spec.xTemp ?? 0.22) * th + (spec.xAct ?? 0.18) * Math.pow(activity, exp) + 0.05 * noise, spec.xMin ?? 0.35, spec.xMax ?? 0.95) : 1;
    return { state: on ? 'marcha' : 'apagado', x };
  }
  // 'production' (motores principales de proceso, con opción de ley de afinidad para bombas/ventiladores con VFD)
  const minIdle = spec.minIdleUnits ?? 0;
  const needed = prodRatio > 0 ? clamp(Math.ceil(prodRatio * n), 1, n) : minIdle;
  const on = idx < needed;
  const exp = spec.affinity ? (spec.affinityExp ?? 2.5) : 1;
  const scaled = prodRatio > 0 ? Math.pow(prodRatio, exp) : 0;
  const x = on ? clamp((spec.xBase ?? 0.65) + (spec.xSpan ?? 0.26) * scaled + 0.05 * noise, spec.xMin ?? 0.35, spec.xMax ?? 0.96) : 1;
  return { state: on ? 'marcha' : 'apagado', x };
}

/**
 * Calcula las consignas de operación (state, x/u) sugeridas por los perfiles para cada equipo.
 * Respeta `manualOverrides` (Set de IDs bajo control manual del operador) y conserva
 * sin cambios la calibración exacta de la planta láctea (700–1 100 kW, ESP §2).
 */
export function computeProfileSetpoints(model, seed, env, currentLoads, manualOverrides = new Set()) {
  const cap = model.production?.capacity_per_h ?? 10000;
  const realistic = env.profileMode === 'realista';
  const prodRatio = env.cipActive ? 0 : clamp(env.requested_per_h / cap, 0, 1);
  // Para la modulación continua de carga mecánica en modo 'realista' usamos la rampa progresiva;
  // la decisión de encendido/apagado de unidades sigue la producción real para no alterar disponibilidad crítica.
  const loadRatio = realistic && typeof env.loadProdRatio === 'number' ? clamp(env.loadProdRatio, 0, 1) : prodRatio;
  const tRefLow = model.environment?.tempRefLow_C ?? 14;
  const tRefSpan = model.environment?.tempRefSpan_C ?? 14;
  const th = clamp((env.temp_C - tRefLow) / tRefSpan, 0, 1);
  const out = {};

  // Agrupamos por proceso para asignar estados diferenciados por unidad
  const byProc = new Map();
  for (const l of model.loads) {
    if (!byProc.has(l.process)) byProc.set(l.process, []);
    byProc.get(l.process).push(l);
  }

  const procSpecs = model.profile?.processes ?? null;

  for (const [proc, list] of byProc.entries()) {
    const n = list.length;
    list.forEach((load, idx) => {
      if (manualOverrides.has(load.id)) {
        out[load.id] = { ...currentLoads[load.id] };
        return;
      }
      const noise = smoothNoise(seed, `load:${load.id}`, env.epoch_s, 1800);
      // En modo 'realista' añadimos micro-variaciones multiescala (360 s y 90 s) de media nula
      // sobre el factor de carga en régimen normal; jamás suaviza arranques, disparos ni maniobras.
      const microRipple = realistic
        ? 0.022 * smoothNoise(seed, `med:${load.id}`, env.epoch_s, 360) +
          0.012 * smoothNoise(seed, `fast:${load.id}`, env.epoch_s, 90)
        : 0;

      if (procSpecs && procSpecs[proc]) {
        const sp = computeParameterizedSetpoint(procSpecs[proc], { load, idx, n, prodRatio, th, env, noise });
        if (realistic) {
          if (load.kind === 'agregada' && sp.state === 'marcha') {
            const rampAdj = 0.06 * (loadRatio - prodRatio);
            sp.u = clamp(sp.u + rampAdj + microRipple * 0.8, 0.2, 0.98);
          } else if (load.kind === 'motor' && sp.state === 'marcha') {
            const rampAdj = 0.14 * (loadRatio - prodRatio);
            sp.x = clamp(sp.x + rampAdj + microRipple, 0.2, 0.98);
          }
        }
        out[load.id] = sp;
        return;
      }

      if (proc === 'refrigeracion') {
        // Mantiene cadena de frío incluso sin producción; compresores con ciclos escalonados
        const heatDemand = 0.38 + 0.28 * th + 0.34 * prodRatio;
        const minForProd = prodRatio > 0 ? Math.ceil(prodRatio * n) : 2;
        const needed = clamp(Math.max(minForProd, Math.ceil(heatDemand * n)), 2, n);
        const on = idx < needed;
        const cycle = 0.08 * Math.sin((2 * Math.PI * (env.epoch_s + idx * 450)) / 1800);
        const x = on ? clamp(0.71 + 0.16 * th + 0.14 * loadRatio + cycle + 0.04 * noise + microRipple, 0.42, 0.98) : 1;
        out[load.id] = { state: on ? 'marcha' : 'apagado', x };
      } else if (proc === 'bombeo') {
        const needed = prodRatio > 0 ? clamp(Math.ceil(prodRatio * n), 1, n) : 0;
        const on = idx < needed;
        const x = on ? clamp(0.70 + 0.22 * loadRatio + 0.06 * noise + microRipple, 0.4, 0.96) : 1;
        out[load.id] = { state: on ? 'marcha' : 'apagado', x };
      } else if (proc === 'aire') {
        // Consumo base incluso en paro; C1 en ciclo carga/descarga, C2 entra por encima de 50 % de producción
        const needed = prodRatio > 0.5 ? n : 1;
        const on = idx < needed;
        const duty = 0.14 * Math.sin((2 * Math.PI * (env.epoch_s + idx * 300)) / 900);
        const baseX = prodRatio > 0 ? 0.62 + 0.22 * loadRatio : 0.38;
        const x = on ? clamp(baseX + duty + 0.05 * noise + microRipple, 0.25, 0.95) : 1;
        out[load.id] = { state: on ? 'marcha' : 'apagado', x };
      } else if (proc === 'envasado') {
        const needed = prodRatio > 0 ? clamp(Math.ceil(prodRatio * n), 1, n) : 0;
        const on = idx < needed;
        const x = on ? clamp(0.70 + 0.20 * loadRatio + 0.05 * noise + microRipple, 0.45, 0.96) : 1;
        out[load.id] = { state: on ? 'marcha' : 'apagado', x };
      } else if (proc === 'cip') {
        const on = env.cipActive;
        const x = on ? clamp(0.88 + 0.05 * noise + microRipple * 0.6, 0.75, 0.96) : 1;
        out[load.id] = { state: on ? 'marcha' : 'apagado', x };
      } else if (proc === 'ventilacion') {
        const activity = env.cipActive ? 0.55 : loadRatio;
        const needed = clamp(Math.round(2 + 3 * th + 3 * (env.cipActive ? 0.55 : prodRatio)), 2, n);
        const on = idx < needed;
        const x = on ? clamp(0.60 + 0.25 * th + 0.10 * activity + 0.05 * noise + microRipple, 0.4, 0.95) : 1;
        out[load.id] = { state: on ? 'marcha' : 'apagado', x };
      } else {
        // Servicios auxiliares agrupados (carga agregada)
        const activity = prodRatio > 0 ? 0.6 + 0.4 * loadRatio : env.cipActive ? 0.55 : 0.15;
        const u = clamp(0.42 + 0.34 * activity + 0.14 * th + 0.05 * noise + microRipple * 0.8, 0.35, 0.96);
        out[load.id] = { state: 'marcha', u };
      }
    });
  }
  return out;
}
