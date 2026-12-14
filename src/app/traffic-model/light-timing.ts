/**
 * Lógica de tiempos de la onda verde, como funciones puras del tiempo de
 * simulación. Dado un instante `t` (segundos), devuelve el color de cada
 * semáforo. La vista 2D y la 3D la usan las dos, así no pueden contradecirse.
 */
import { CORRIDOR_LENGTH_M, QUINTANA_INDEX, TRANSVERSAL_STREETS } from './corridor';

export type LightColor = 'red' | 'yellow' | 'green';

/** Sentido de circulación por la ruta. north = de Chile hacia Leoncio de la Barrera. */
export type TravelDirection = 'north' | 'south';

export interface LightTimingParams {
  greenWaveSpeedKmh: number;
  greenDurationS: number;
  northboundPhaseDelayS: number;
  yellowDurationS: number;
}

export const DEFAULT_LIGHT_TIMING: LightTimingParams = {
  greenWaveSpeedKmh: 55,
  greenDurationS: 32,
  northboundPhaseDelayS: 73,
  yellowDurationS: 2,
};

/** Segundos que una transversal necesita de rojo simultáneo en la ruta para darle verde. */
const TRANSVERSAL_MIN_WINDOW_S = 18;

export interface MainLightPhase {
  state: LightColor;
  greenCountdown: number;
  yellowCountdown: number;
  redCountdown: number;
  /** Segundos que lleva en rojo (0 si no está en rojo). */
  redElapsed: number;
}

export interface CorridorLightState {
  north: MainLightPhase[];
  south: MainLightPhase[];
  /** Flecha de giro a la izquierda del sentido sur (solo Quintana la tiene). */
  southLeftTurn: { state: 'green' | 'off'; countdown: number }[];
  /** Los dos lados de una misma transversal cambian juntos. */
  transversal: LightColor[];
  /**
   * Segundos que le quedan a cada transversal en su color actual (en rojo,
   * hasta el verde). `undefined` si la transversal nunca recibe verde.
   */
  transversalCountdown: (number | undefined)[];
}

export function cycleLengthS(params: LightTimingParams): number {
  const totalTravelTime = (CORRIDOR_LENGTH_M / 1000 / params.greenWaveSpeedKmh) * 3600;
  return totalTravelTime / 2;
}

/** Instante del ciclo en que arranca el verde de cada semáforo de la ruta. */
export function mainLightOffsetsS(params: LightTimingParams, direction: TravelDirection): number[] {
  const speedMps = (params.greenWaveSpeedKmh * 1000) / 3600;
  return TRANSVERSAL_STREETS.map((street) =>
    direction === 'south'
      ? street.distance.south / speedMps
      : street.distance.north / speedMps + params.northboundPhaseDelayS,
  );
}

/** Los primeros cruces tienen verde extendido para descomprimir la cola inicial. */
export function mainGreenDurationS(params: LightTimingParams, index: number): number {
  const base = params.greenDurationS;
  if (index < 1) return base + 10;
  if (index <= 2) return base + 17;
  if (index === 3) return base + 14;
  if (index === 4) return base + 6.5;
  return base;
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

export function mainLightPhase(
  t: number,
  index: number,
  direction: TravelDirection,
  params: LightTimingParams,
  offsets: number[] = mainLightOffsetsS(params, direction),
): MainLightPhase {
  const cycleLen = cycleLengthS(params);
  const greenDur = mainGreenDurationS(params, index);
  const yellowDur = params.yellowDurationS;
  const timeInCycle = positiveModulo(t - offsets[index], cycleLen);

  if (timeInCycle < greenDur) {
    return { state: 'green', greenCountdown: greenDur - timeInCycle, yellowCountdown: 0, redCountdown: 0, redElapsed: 0 };
  }
  if (timeInCycle < greenDur + yellowDur) {
    return { state: 'yellow', greenCountdown: 0, yellowCountdown: greenDur + yellowDur - timeInCycle, redCountdown: 0, redElapsed: 0 };
  }
  return {
    state: 'red',
    greenCountdown: 0,
    yellowCountdown: 0,
    redCountdown: cycleLen - timeInCycle,
    redElapsed: timeInCycle - greenDur - yellowDur,
  };
}

/**
 * Semáforo de una transversal. Se pone en verde cuando los dos sentidos de la
 * ruta están en rojo a la vez durante más de 18 s; pasa a amarillo cuando a
 * alguno le quedan 4 s de rojo (amarillo + 2 s de todo rojo).
 */
export function transversalLightState(
  northPhase: MainLightPhase,
  southPhase: MainLightPhase,
  params: LightTimingParams,
): LightColor {
  if (northPhase.state !== 'red' || southPhase.state !== 'red') return 'red';

  const remaining = Math.min(northPhase.redCountdown, southPhase.redCountdown);
  const elapsed = Math.min(northPhase.redElapsed, southPhase.redElapsed);
  if (elapsed + remaining <= TRANSVERSAL_MIN_WINDOW_S) return 'red';

  const clearance = params.yellowDurationS + 2;
  if (remaining > clearance) return 'green';
  if (remaining > clearance - params.yellowDurationS) return 'yellow';
  return 'red';
}

/** Segundos que le quedan a un semáforo de la ruta en su color actual (en rojo, hasta el verde). */
export function mainLightCountdownS(phase: MainLightPhase): number {
  if (phase.state === 'green') return phase.greenCountdown;
  if (phase.state === 'yellow') return phase.yellowCountdown;
  return phase.redCountdown;
}

/** Instante del ciclo en que una transversal pasa a cada color. */
interface TransversalColorChange {
  cycleSecond: number;
  color: LightColor;
}

const TRANSVERSAL_SCHEDULE_STEP_S = 0.01;
const transversalScheduleCache = new Map<string, TransversalColorChange[][]>();

/**
 * Los cambios de color de cada transversal dentro de un ciclo. Se calculan
 * recorriendo el ciclo con la misma función que da el color, así la cuenta
 * regresiva no puede contradecir al semáforo. Se guarda por juego de parámetros.
 */
function transversalCycleSchedule(params: LightTimingParams): TransversalColorChange[][] {
  const key = JSON.stringify(params);
  const cached = transversalScheduleCache.get(key);
  if (cached) return cached;

  const cycleLen = cycleLengthS(params);
  const northOffsets = mainLightOffsetsS(params, 'north');
  const southOffsets = mainLightOffsetsS(params, 'south');
  const schedule = TRANSVERSAL_STREETS.map((_, i) => {
    const colorAt = (t: number) =>
      transversalLightState(
        mainLightPhase(t, i, 'north', params, northOffsets),
        mainLightPhase(t, i, 'south', params, southOffsets),
        params,
      );
    const changes: TransversalColorChange[] = [];
    // Arranca un paso antes de 0 para no perder un cambio justo en el borde del ciclo.
    let previous = colorAt(-TRANSVERSAL_SCHEDULE_STEP_S);
    for (let t = 0; t < cycleLen; t += TRANSVERSAL_SCHEDULE_STEP_S) {
      const color = colorAt(t);
      if (color !== previous) changes.push({ cycleSecond: t, color });
      previous = color;
    }
    return changes;
  });
  transversalScheduleCache.set(key, schedule);
  return schedule;
}

/** El color que sigue a cada uno en una transversal. */
const NEXT_TRANSVERSAL_COLOR: Record<LightColor, LightColor> = { red: 'green', green: 'yellow', yellow: 'red' };

function transversalCountdownS(
  t: number,
  color: LightColor,
  changes: TransversalColorChange[],
  cycleLen: number,
): number | undefined {
  const target = NEXT_TRANSVERSAL_COLOR[color];
  const cycleSecond = positiveModulo(t, cycleLen);
  let best: number | undefined;
  for (const change of changes) {
    if (change.color !== target) continue;
    const wait = positiveModulo(change.cycleSecond - cycleSecond, cycleLen);
    if (best === undefined || wait < best) best = wait;
  }
  return best;
}

export function corridorLightState(t: number, params: LightTimingParams): CorridorLightState {
  const northOffsets = mainLightOffsetsS(params, 'north');
  const southOffsets = mainLightOffsetsS(params, 'south');
  const north = TRANSVERSAL_STREETS.map((_, i) => mainLightPhase(t, i, 'north', params, northOffsets));
  const south = TRANSVERSAL_STREETS.map((_, i) => mainLightPhase(t, i, 'south', params, southOffsets));

  const southLeftTurn = south.map((phase, i) => {
    if (i === QUINTANA_INDEX && phase.state === 'green' && north[i].state === 'red') {
      return { state: 'green' as const, countdown: Math.min(phase.greenCountdown, north[i].redCountdown) };
    }
    return { state: 'off' as const, countdown: 0 };
  });

  const transversal = north.map((northPhase, i) => transversalLightState(northPhase, south[i], params));
  const schedule = transversalCycleSchedule(params);
  const cycleLen = cycleLengthS(params);
  const transversalCountdown = transversal.map((color, i) => transversalCountdownS(t, color, schedule[i], cycleLen));

  return { north, south, southLeftTurn, transversal, transversalCountdown };
}
