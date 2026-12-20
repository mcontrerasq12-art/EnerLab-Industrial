// EnerLab Industrial — terminología técnica, etiquetas dinámicas por planta y catálogo H5 (ESP §2, §5).
// Regla obligatoria: usar siempre "tensión" / "tensión eléctrica", jamás el anglicismo equivalente.

export const APP_TITLE = 'EnerLab Industrial';
export const APP_SUBTITLE = 'Electricidad Industrial TECSUP';

export const BREAKER_LABELS = Object.freeze({
  cerrado: 'Cerrado',
  abierto: 'Abierto',
  disparado: 'Disparado',
});

export const LOAD_STATE_LABELS = Object.freeze({
  marcha: 'En marcha',
  arranque: 'Arranque',
  apagado: 'Apagado',
});

export const CONDITION_LABELS = Object.freeze({
  normal: 'Normal',
  aviso: 'Aviso (90–100 %)',
  sobrecarga: 'Sobrecarga (> 100 %)',
  subtension: 'Subtensión (< 0,95 pu)',
  'subtension-severa': 'Subtensión severa (< 0,70 pu)',
  sobretension: 'Sobretensión (> 1,05 pu)',
  'sin-tension': 'Sin tensión',
});

export const ALARM_STATE_LABELS = Object.freeze({
  activa: 'Activa',
  reconocida: 'Reconocida',
  normal: 'Normal',
});

export const SEVERITY_LABELS = Object.freeze({
  info: 'Información',
  aviso: 'Aviso',
  critica: 'Crítica',
});

export const SHIFT_LABELS = Object.freeze({
  'turno-1': 'Turno 1 (00:00–08:00)',
  'turno-2': 'Turno 2 (08:00–16:00)',
  'turno-3': 'Turno 3 (16:00–24:00)',
});

export const DAY_TYPE_LABELS = Object.freeze({
  laborable: 'Día laborable',
  sabado: 'Sábado',
  domingo: 'Domingo',
});

export const BREAKER_SIDE_LABELS = Object.freeze({
  'aguas-arriba': 'Aguas arriba del interruptor',
  'aguas-abajo': 'Aguas abajo del interruptor',
});

export const SIM_MODE_LABELS = Object.freeze({
  libre: 'Simulación libre',
  guiado: 'Entrenamiento guiado',
  evaluacion: 'Modo evaluación',
});


export const METER_LABELS = Object.freeze({
  'PM-00': 'PM-00 · Tablero General (TG)',
  'PM-01': 'PM-01 · Compresores frigoríficos',
  'PM-02': 'PM-02 · Bombas de proceso',
  'PM-03': 'PM-03 · Compresores de aire',
  'PM-04': 'PM-04 · Envasado',
  'PM-05': 'PM-05 · Limpieza CIP',
  'PM-06': 'PM-06 · Ventilación y auxiliares',
  'SUM-MT': 'SUM-MT · Suministro equivalente MT (calculado)',
});

export const METER_SHORT_NAMES = Object.freeze({
  'PM-00': 'Tablero General',
  'PM-01': 'Refrigeración',
  'PM-02': 'Bombeo proceso',
  'PM-03': 'Aire comprimido',
  'PM-04': 'Envasado',
  'PM-05': 'Limpieza CIP',
  'PM-06': 'Ventilación y aux.',
  'SUM-MT': 'Suministro MT (calc.)',
});

/** Devuelve la etiqueta completa `PM-0x · Proceso` adaptada a la planta activa. */
export function getMeterLabel(meterId, modelMeta = null) {
  if (!modelMeta || modelMeta.plantId === 'lactea') {
    return METER_LABELS[meterId] ?? meterId;
  }
  const m = modelMeta.meters?.find((x) => x.id === meterId);
  if (!m) return METER_LABELS[meterId] ?? meterId;
  if (m.name.startsWith(meterId)) return m.name;
  return `${meterId} · ${m.name}`;
}

/** Devuelve el nombre corto del proceso asociado a un analizador para la planta activa. */
export function getMeterShortName(meterId, modelMeta = null) {
  if (!modelMeta || modelMeta.plantId === 'lactea') {
    return METER_SHORT_NAMES[meterId] ?? meterId;
  }
  const m = modelMeta.meters?.find((x) => x.id === meterId);
  if (!m) return METER_SHORT_NAMES[meterId] ?? meterId;
  if (meterId === 'SUM-MT') return 'Suministro MT (calc.)';
  return m.name;
}

/** Catálogo completo de las cinco plantas industriales habilitadas (ESP §2, H5). */
export const PLANT_CATALOG = Object.freeze([
  {
    id: 'lactea',
    group: 1,
    name: 'Planta Láctea',
    subtitle: 'Grupo 1 · 1 600 kVA · 380 V',
    transformer: '1 600 kVA · 22,9 / 0,38 kV',
    demandRange: '700–1 100 kW en producción típica',
    unit: 'L',
    processes: 'Refrigeración, bombeo, aire comprimido, envasado, limpieza CIP y auxiliares.',
    challenge: 'Compensación reactiva y gestión de demanda.',
    defaultChallengeFile: './data/scenarios/retos/lactea-compensacion.json',
    status: 'habilitada',
    image: './assets/img/plantas/lactea-envasado.jpg',
    alt: 'Pasteurizador de placas, tanques y línea de envasado de leche',
  },
  {
    id: 'cervecera',
    group: 2,
    name: 'Planta Cervecera',
    subtitle: 'Grupo 2 · 2 000 kVA · 440 V',
    transformer: '2 000 kVA · 22,9 / 0,44 kV',
    demandRange: '800–1 400 kW en producción típica',
    unit: 'hL',
    processes: 'Refrigeración y glicol, molienda/cocción, bombeo, embotellado, CO₂ y CIP.',
    challenge: 'Gestión de máxima demanda en horario punta.',
    defaultChallengeFile: './data/scenarios/retos/cervecera-demanda.json',
    status: 'habilitada',
    image: './assets/img/plantas/cervecera-envasado.jpg',
    alt: 'Calderas de elaboración y línea de embotellado de cerveza en vidrio ámbar',
  },
  {
    id: 'cementera',
    group: 3,
    name: 'Planta Cementera',
    subtitle: 'Grupo 3 · 2 500 kVA · 480 V',
    transformer: '2 500 kVA · 22,9 / 0,48 kV',
    demandRange: '1 200–2 000 kW en producción típica',
    unit: 't',
    processes: 'Trituración, molienda de bolas, ventilación/filtros, fajas, silos y ensacado.',
    challenge: 'Control de sobrecarga en T1 y arranques de motores de gran potencia.',
    defaultChallengeFile: './data/scenarios/retos/cementera-arranques.json',
    status: 'habilitada',
    image: './assets/img/plantas/cementera.jpg',
    alt: 'Planta industrial cementera con horno rotatorio, silos y subestación eléctrica',
  },
  {
    id: 'minera',
    group: 4,
    name: 'Planta Minera',
    subtitle: 'Grupo 4 · 4 000 kVA · 690 V',
    transformer: '4 000 kVA · 22,9 / 0,69 kV',
    demandRange: '1 700–2 800 kW en producción típica',
    unit: 't',
    processes: 'Chancado, molienda concentradora, bombeo/drenaje crítico, ventilación mina y flotación.',
    challenge: 'Restricción de tensión de suministro y continuidad de cargas críticas.',
    defaultChallengeFile: './data/scenarios/retos/minera-restriccion.json',
    status: 'habilitada',
    image: './assets/img/plantas/minera.jpg',
    alt: 'Planta concentradora minera con fajas transportadoras y subestación de alta tensión',
  },
  {
    id: 'textil',
    group: 5,
    name: 'Planta Textil',
    subtitle: 'Grupo 5 · 1 000 kVA · 380 V',
    transformer: '1 000 kVA · 22,9 / 0,38 kV',
    demandRange: '350–700 kW en producción típica',
    unit: 'm',
    processes: 'Hilandería (VFD), tejeduría, tintorería, acabado, aire comprimido y climatización.',
    challenge: 'Operación eficiente y gestión de carga (armónicos/desequilibrio en V1.x).',
    defaultChallengeFile: './data/scenarios/retos/textil-eficiencia.json',
    status: 'habilitada',
    image: './assets/img/plantas/textil.jpg',
    alt: 'Hilandería industrial con hileras de máquinas y bobinas de hilo',
  },
]);

export const GROUP_CATALOG = Object.freeze(
  PLANT_CATALOG.map((p) => ({
    group: p.group,
    label: `Grupo ${p.group} · ${p.name}`,
    plantId: p.id,
    plantName: p.name,
  }))
);

export function getPlantCatalogEntry(plantId) {
  return PLANT_CATALOG.find((p) => p.id === plantId) ?? PLANT_CATALOG[0];
}
