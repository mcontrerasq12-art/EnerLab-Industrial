// Versión del motor de cálculo. Se registra en resultados, sesiones y evidencias.
export const ENGINE_VERSION = '1.0.0';
export const SUPPORTED_PLANT_SCHEMA_MAJOR = 1;
export const SUPPORTED_SCENARIO_SCHEMA_MAJOR = 1;

/** Capacidades del motor (U03): los retos que exijan una capacidad false se rechazan. */
export const CAPABILITIES = Object.freeze({
  regimenPermanente: true,
  flujoRadialEquilibrado: true,
  bancoManual: true,
  bancoAutomatico: true, // H2
  relojVirtual: true, // H2
  protecciones: true, // H2
  produccion: true, // H2
  armonicos: false, // V1.x
  desequilibrio: false, // V1.x
  generacionAislada: false,
  multiplesTransformadores: false,
});
