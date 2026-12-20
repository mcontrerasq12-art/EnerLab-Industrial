// EnerLab Industrial — API pública del motor (H1 + H2). Módulo puro, sin DOM.
export { ENGINE_VERSION, CAPABILITIES, SUPPORTED_PLANT_SCHEMA_MAJOR, SUPPORTED_SCENARIO_SCHEMA_MAJOR } from './version.js';
export { validatePlant, validateState, validateScenario } from './validation.js';
export { compileModel, defaultState, fullLoadState, cloneState } from './model.js';
export { solveStatic, classifyLoading, classifyVoltage } from './simulator.js';
export { createSimulation } from './temporal.js';
export { idealCase } from './ideal.js';
export { motorRated, motorPQ, motorStartPQ, motorRatedCurrent_A, aggregatePQ } from './loads.js';
export {
  bankQ_kvar,
  bankEffectiveStepKvar,
  isValidSteps,
  createBankController,
  evaluateAutoBankDirection,
  advanceBankController,
} from './compensation.js';
export {
  LIMA_OFFSET_S,
  ALLOWED_STEPS_S,
  ALLOWED_SPEEDS,
  DEMAND_WINDOW_S,
  parseIsoLima_s,
  limaParts,
  formatIsoLima,
  createClock,
  computeNextTime_s,
} from './clock.js';
export { hash32, randUniform, randSigned, smoothNoise } from './random.js';
export { createCommandQueue, enqueueCommand, popDueCommands } from './commands.js';
export { createEventLog, recordEvent } from './events.js';
export {
  DEFAULT_CIP_WINDOWS,
  ambientTemp_C,
  isCipWindow,
  requestedProductionRate,
  evaluateEnvironment,
  computeProfileSetpoints,
} from './profiles.js';
export {
  evaluateProduction,
  createProductionTracker,
  integrateProduction,
  computeIde,
} from './production.js';
export {
  DEFAULT_PEAK_HOURS,
  isPeakTime,
  createEnergyTracker,
  integrateMeterSlice,
  integrateStep,
  meterEnergySummary,
  energySummary,
} from './energy.js';
export {
  createProtectionState,
  advanceProtection,
  evaluateBreakerReset,
  clearProtectionTrip,
} from './protection.js';
export { createAlarmManager, syncAlarm, acknowledgeAlarm, alarmSnapshot } from './alarms.js';
export { DEFAULT_TARIFF, validateTariff, calculateTariffCost } from './tariff.js';
export { DEFAULT_PRODUCTION_TOL_REL, compareScenarios } from './comparison.js';
export {
  SUPPORTED_OBJECTIVE_METRICS,
  checkChallengeCapabilities,
  applyScenarioOverrides,
  evaluateChallengeObjectives,
} from './challenges.js';
export { ND } from './units.js';
