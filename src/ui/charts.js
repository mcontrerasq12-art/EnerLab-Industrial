// EnerLab Industrial — gráficos de tendencia SVG modulares sin dependencias externas.
// Solo formatea y traza series entregadas por el motor; jamás recalcula variables eléctricas.

import { formatNumber } from '../format/number.js';
import { formatTimeLima } from '../format/datetime.js';

/**
 * Renderiza un gráfico SVG de líneas múltiples con cuadrícula, ejes formateados en español
 * y leyenda clara.
 * @param {object} opts { width, height, points, series:[{label, color, getValue, unit, decimals}], yMin, yMax }
 */
export function renderLineChartSVG({
  width = 580,
  height = 200,
  points = [],
  series = [],
  yMin = null,
  yMax = null,
  emptyText = 'Esperando muestras del reloj virtual…',
}) {
  const padL = 58;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (!points || points.length < 2) {
    return `<div class="chart-box">
      <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Gráfico de tendencias">
        <text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="scada-muted" font-size="12">${emptyText}</text>
      </svg>
    </div>`;
  }

  let lo = yMin !== null ? yMin : Infinity;
  let hi = yMax !== null ? yMax : -Infinity;
  for (const s of series) {
    for (const pt of points) {
      const v = s.getValue(pt);
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (yMin === null && v < lo) lo = v;
        if (yMax === null && v > hi) hi = v;
      }
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1; }
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const margin = (hi - lo) * 0.08;
  if (yMin === null) lo = Math.max(0, lo - margin);
  if (yMax === null) hi += margin;

  const t0 = points[0].t_s;
  const t1 = points[points.length - 1].t_s;
  const tSpan = Math.max(1, t1 - t0);
  const xOf = (t) => padL + ((t - t0) / tSpan) * plotW;
  const yOf = (v) => padT + plotH - ((v - lo) / (hi - lo)) * plotH;

  // Líneas de cuadrícula horizontal (4 divisiones)
  const yTicks = [];
  for (let i = 0; i <= 4; i++) {
    const val = lo + ((hi - lo) * i) / 4;
    const y = yOf(val);
    const dec = series[0]?.decimals ?? 1;
    yTicks.push(`
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1"/>
      <text x="${padL - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="scada-mono" font-size="10.5">${formatNumber(val, dec)}</text>
    `);
  }

  // Etiquetas de tiempo en el eje X (inicio, medio, fin)
  const xIndices = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const xTicks = xIndices.map((idx) => {
    const pt = points[idx];
    const x = xOf(pt.t_s);
    const anchor = idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle';
    return `<text x="${x.toFixed(1)}" y="${height - 7}" text-anchor="${anchor}" class="scada-mono" font-size="10.5">${formatTimeLima(pt.epoch_s)}</text>`;
  });

  // Polilíneas por serie
  const paths = series.map((s) => {
    const segs = [];
    let current = [];
    for (const pt of points) {
      const v = s.getValue(pt);
      if (typeof v === 'number' && Number.isFinite(v)) {
        current.push(`${xOf(pt.t_s).toFixed(1)},${yOf(v).toFixed(1)}`);
      } else if (current.length > 0) {
        segs.push(current);
        current = [];
      }
    }
    if (current.length > 0) segs.push(current);
    return segs
      .map(
        (seg) =>
          `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" points="${seg.join(' ')}"/>`
      )
      .join('');
  });

  // Leyenda con último valor entregado por el motor
  const lastPt = points[points.length - 1];
  const legend = series
    .map((s) => {
      const v = s.getValue(lastPt);
      const txt = formatNumber(v, s.decimals ?? 2, { unit: s.unit ?? '' });
      return `<span><i class="legend-dot" style="background:${s.color}"></i>${s.label}: <strong class="num">${txt}</strong></span>`;
    })
    .join('');

  return `<div class="chart-box">
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Tendencia temporal">
      ${yTicks.join('')}
      ${xTicks.join('')}
      ${paths.join('')}
    </svg>
    <div class="chart-legend">${legend}</div>
  </div>`;
}
