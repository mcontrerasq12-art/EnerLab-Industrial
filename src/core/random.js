// EnerLab Industrial — aleatoriedad determinista basada en contador (PLAN §7, §10.1, T04).
// Módulo puro y sin estado: valor = hash(semilla, clave, índiceDeTiempo).
// Las órdenes manuales, la velocidad y el orden de evaluación jamás alteran la secuencia exógena.

/** Hash entero sin signo de 32 bits (FNV-1a + mezcla SplitMix32). */
export function hash32(seed, key, index) {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  const s = String(key);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= (index | 0) >>> 0;
  h = Math.imul(h, 16777619) >>> 0;
  // Finalizador Murmur3 / avalanche
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Número pseudoaleatorio determinista uniforme en [0, 1). */
export function randUniform(seed, key, index) {
  return hash32(seed, key, index) / 4294967296;
}

/** Número determinista centrado en [-1, 1) con distribución triangular (suave, sin extremos raros). */
export function randSigned(seed, key, index) {
  const a = randUniform(seed, `${key}:a`, index);
  const b = randUniform(seed, `${key}:b`, index);
  return a - b;
}

/** Ruido suave interpolado linealmente entre bloques de duración `period_s` segundos. */
export function smoothNoise(seed, key, t_s, period_s = 3600) {
  const idx = Math.floor(t_s / period_s);
  const frac = (t_s - idx * period_s) / period_s;
  // Interpolación coseno (C1 continua)
  const w = 0.5 * (1 - Math.cos(Math.PI * frac));
  const v0 = randSigned(seed, key, idx);
  const v1 = randSigned(seed, key, idx + 1);
  return v0 + (v1 - v0) * w;
}
