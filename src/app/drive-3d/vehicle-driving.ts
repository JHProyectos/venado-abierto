/**
 * Movimiento del auto sobre el recorrido: aceleración, freno, control de
 * crucero, piloto automático y conteo de paradas y semáforos en rojo.
 * Funciones puras: reciben el estado y devuelven el nuevo.
 */
import { CorridorLightState, LightColor, mainLightCountdownS } from '../traffic-model/light-timing';
import { DriveRoute, StopControl } from './drive-route';

export const VEHICLE_DYNAMICS = {
  accelerationMps2: 2.8,
  brakingMps2: 6.5,
  coastingMps2: 0.35,
  /** Freno cómodo con el que el piloto automático planifica la detención. */
  comfortableBrakingMps2: 2.5,
  maxSpeedMps: 80 / 3.6,
  /** El piloto automático detiene el centro del auto a esta distancia de la línea. */
  stopMarginM: 2.5,
  stoppedBelowMps: 0.2,
  movingAboveMps: 2,
  /** Distancia entre centros con el auto de adelante cuando están detenidos. */
  followingMinGapM: 7,
  /** Segundos de separación que se suman al seguir a otro auto en movimiento. */
  followingHeadwayS: 1,
  /** Distancia entre centros a la que dos autos se tocan. */
  bumperToBumperM: 4.6,
} as const;

export interface DriverInput {
  accelerate: boolean;
  brake: boolean;
  cruise: boolean;
  autopilot: boolean;
}

export interface VehicleState {
  /** Posición sobre el recorrido (m desde el inicio). */
  s: number;
  speedMps: number;
  /** El auto ya arrancó alguna vez (antes de eso no corre el tiempo de viaje). */
  started: boolean;
  moving: boolean;
  tripTimeS: number;
  stoppedTimeS: number;
  stops: number;
  /**
   * Veces que frenó fuerte y volvió a acelerar (una parada completa también
   * cuenta). Un auto que va clavado a su velocidad casi no suma.
   */
  slowdowns: number;
  /** Para contar las frenadas: la mayor velocidad desde la última, la menor de la frenada en curso y si está frenando. */
  speedPeakMps: number;
  speedValleyMps: number;
  slowing: boolean;
  /** Suma de lo que bajó v² en las frenadas (m²/s²): la energía de movimiento que se tiró en los frenos. */
  brakedSpeedSqM2s2: number;
  redRuns: number;
  /** Veces que chocó al auto de adelante. */
  crashes: number;
  /** Mayor velocidad alcanzada en el viaje. */
  maxSpeedMps: number;
  /** Metros recorridos (no se reinicia con los cambios de carril, como `s`). */
  distanceM: number;
}

export interface VehicleStepResult {
  state: VehicleState;
  /** Semáforo que el auto cruzó en rojo en este paso, si hubo. */
  redRunAt?: StopControl;
  /** En este paso chocó al auto de adelante. */
  crashed: boolean;
  finished: boolean;
}

/** Auto que va adelante por el mismo carril. */
export interface LeaderAhead {
  /** Distancia entre centros, sobre el recorrido. */
  gapM: number;
  speedMps: number;
  /**
   * false cuando todavía va por el otro carril y solo se lo respeta para
   * acomodarse antes de que un carril se cierre: no se lo puede chocar.
   */
  physical?: boolean;
}

/** Seguimiento de un conductor temerario: se pega mucho más al de adelante. */
const RECKLESS_MIN_GAP_M = 5.8;
const RECKLESS_HEADWAY_S = 0.25;

/** Cuánto tiene que bajar la velocidad desde su pico para contar una frenada, y cuánto tiene que recuperar para que termine. */
const SLOWDOWN_DROP_MPS = 3.5;
const SLOWDOWN_RECOVERY_MPS = 3;

/** Actualiza el conteo de frenadas con la velocidad de este paso. */
function trackSlowdowns(state: VehicleState, speedMps: number): Pick<VehicleState, 'slowdowns' | 'speedPeakMps' | 'speedValleyMps' | 'slowing' | 'brakedSpeedSqM2s2'> {
  let { slowdowns, speedPeakMps, speedValleyMps, slowing, brakedSpeedSqM2s2 } = state;
  if (!slowing) {
    speedPeakMps = Math.max(speedPeakMps, speedMps);
    if (speedMps < speedPeakMps - SLOWDOWN_DROP_MPS) {
      slowing = true;
      speedValleyMps = speedMps;
      slowdowns++;
      brakedSpeedSqM2s2 += speedPeakMps * speedPeakMps - speedMps * speedMps;
    }
  } else {
    if (speedMps < state.speedMps) brakedSpeedSqM2s2 += state.speedMps * state.speedMps - speedMps * speedMps;
    speedValleyMps = Math.min(speedValleyMps, speedMps);
    if (speedMps > speedValleyMps + SLOWDOWN_RECOVERY_MPS) {
      slowing = false;
      speedPeakMps = speedMps;
    }
  }
  return { slowdowns, speedPeakMps, speedValleyMps, slowing, brakedSpeedSqM2s2 };
}

/**
 * Supuestos para estimar, muy por arriba, la nafta que se pierde por frenar y
 * volver a acelerar. El precio hay que actualizarlo de vez en cuando.
 */
export const FUEL_ESTIMATE = {
  carMassKg: 1300,
  /** Energía de un litro de nafta. */
  fuelEnergyJPerL: 32e6,
  /** Qué parte llega a las ruedas (motor + transmisión). */
  drivetrainEfficiency: 0.2,
  /** Lo que gasta el motor al ralentí, parado. */
  idleLitersPerHour: 0.7,
  /** Pesos por litro (aproximado). */
  pricePerLiterArs: 1700,
};

/** Litros de más por las frenadas (hay que recuperar esa velocidad) y por el tiempo parado con el motor andando. */
export function extraFuelLiters(state: Pick<VehicleState, 'brakedSpeedSqM2s2' | 'stoppedTimeS'>): number {
  const recoveryEnergyJ = 0.5 * FUEL_ESTIMATE.carMassKg * state.brakedSpeedSqM2s2;
  const accelerationLiters = recoveryEnergyJ / (FUEL_ESTIMATE.fuelEnergyJPerL * FUEL_ESTIMATE.drivetrainEfficiency);
  return accelerationLiters + (state.stoppedTimeS / 3600) * FUEL_ESTIMATE.idleLitersPerHour;
}

export function initialVehicleState(): VehicleState {
  return { s: 0, speedMps: 0, started: false, moving: false, tripTimeS: 0, stoppedTimeS: 0, stops: 0, slowdowns: 0, speedPeakMps: 0, speedValleyMps: 0, slowing: false, brakedSpeedSqM2s2: 0, redRuns: 0, crashes: 0, maxSpeedMps: 0, distanceM: 0 };
}

export function controlLightColor(control: StopControl, corridor: CorridorLightState): LightColor {
  if (control.light.kind === 'transversal') return corridor.transversal[control.streetIndex];
  return control.light.direction === 'north'
    ? corridor.north[control.streetIndex].state
    : corridor.south[control.streetIndex].state;
}

/** Segundos que le quedan al color actual del semáforo de una línea de frenado. */
export function controlCountdownS(control: StopControl, corridor: CorridorLightState): number | undefined {
  if (control.light.kind === 'transversal') return corridor.transversalCountdown[control.streetIndex];
  const phases = control.light.direction === 'north' ? corridor.north : corridor.south;
  return mainLightCountdownS(phases[control.streetIndex]);
}

/** Próxima línea de frenado por delante de `s`. */
export function nextControlAhead(route: DriveRoute, s: number): StopControl | undefined {
  return route.controls.find((control) => control.s > s);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Velocidad objetivo del piloto automático: la de la onda verde, salvo que
 * tenga que frenar para un rojo o un amarillo que no llega a pasar.
 */
function autopilotTargetSpeed(state: VehicleState, route: DriveRoute, corridor: CorridorLightState, cruiseSpeedMps: number): number {
  const control = nextControlAhead(route, state.s);
  if (!control) return cruiseSpeedMps;

  const color = controlLightColor(control, corridor);
  const distanceToStop = control.s - VEHICLE_DYNAMICS.stopMarginM - state.s;
  if (color === 'green') return cruiseSpeedMps;

  if (color === 'yellow') {
    // Sigue si cruza la línea antes de que termine el amarillo, o si ya no
    // puede frenar ni a fondo. Si no, frena aunque tenga que hacerlo firme.
    const yellowLeftS = controlCountdownS(control, corridor) ?? 0;
    const clearsBeforeRed = state.speedMps * yellowLeftS > control.s - state.s + 1;
    const hardStoppingDistance = (state.speedMps * state.speedMps) / (2 * VEHICLE_DYNAMICS.brakingMps2);
    if (clearsBeforeRed || hardStoppingDistance > control.s - state.s) return cruiseSpeedMps;
  }

  if (distanceToStop <= 0) return 0;
  const stoppingProfileSpeed = Math.sqrt(2 * VEHICLE_DYNAMICS.comfortableBrakingMps2 * distanceToStop);
  return Math.min(cruiseSpeedMps, stoppingProfileSpeed);
}

/**
 * Velocidad máxima para no alcanzar al auto de adelante: la que permite frenar
 * con suavidad hasta quedar a la distancia mínima, contando la separación en segundos.
 */
export function followingTargetSpeed(ownSpeedMps: number, leader: LeaderAhead, reckless = false): number {
  const minGapM = reckless ? RECKLESS_MIN_GAP_M : VEHICLE_DYNAMICS.followingMinGapM;
  const headwayS = reckless ? RECKLESS_HEADWAY_S : VEHICLE_DYNAMICS.followingHeadwayS;
  const room = leader.gapM - minGapM - headwayS * ownSpeedMps;
  return Math.sqrt(Math.max(leader.speedMps * leader.speedMps + 2 * VEHICLE_DYNAMICS.comfortableBrakingMps2 * room, 0));
}

/**
 * Velocidad máxima por los tramos lentos del recorrido (las curvas al doblar):
 * adentro, la del tramo; antes, la que todavía permite frenar con suavidad hasta ella.
 */
export function curveTargetSpeed(route: DriveRoute, s: number): number {
  let limit = Infinity;
  for (const zone of route.speedLimits) {
    if (s > zone.endS) continue;
    const distanceM = Math.max(zone.startS - s, 0);
    limit = Math.min(limit, Math.sqrt(zone.maxSpeedMps * zone.maxSpeedMps + 2 * VEHICLE_DYNAMICS.comfortableBrakingMps2 * distanceM));
  }
  return limit;
}

export function stepVehicle(
  state: VehicleState,
  input: DriverInput,
  route: DriveRoute,
  corridor: CorridorLightState,
  dtS: number,
  cruiseSpeedMps: number,
  leader?: LeaderAhead,
  reckless = false,
): VehicleStepResult {
  const dynamics = VEHICLE_DYNAMICS;
  let acceleration: number;

  if (input.brake) {
    acceleration = -dynamics.brakingMps2;
  } else if (input.accelerate) {
    acceleration = dynamics.accelerationMps2;
  } else if (input.autopilot) {
    let target = Math.min(autopilotTargetSpeed(state, route, corridor, cruiseSpeedMps), curveTargetSpeed(route, state.s));
    if (leader) target = Math.min(target, followingTargetSpeed(state.speedMps, leader, reckless));
    acceleration = clamp((target - state.speedMps) * 2, -dynamics.brakingMps2, dynamics.accelerationMps2);
  } else if (input.cruise) {
    // El crucero mantiene la velocidad pero no se lleva puesto al de adelante.
    const cruiseTarget = Math.min(cruiseSpeedMps, curveTargetSpeed(route, state.s));
    const target = leader ? Math.min(cruiseTarget, followingTargetSpeed(state.speedMps, leader)) : cruiseTarget;
    acceleration = clamp((target - state.speedMps) * 1.5, -dynamics.brakingMps2, dynamics.accelerationMps2);
  } else {
    acceleration = -dynamics.coastingMps2;
  }

  let speedMps = clamp(state.speedMps + acceleration * dtS, 0, dynamics.maxSpeedMps);
  let s = Math.min(state.s + ((state.speedMps + speedMps) / 2) * dtS, route.length);

  // No se puede atravesar al auto de adelante: si lo alcanza, queda pegado y se cuenta el choque.
  let crashed = false;
  if (leader && leader.physical !== false) {
    const contactS = state.s + leader.gapM - dynamics.bumperToBumperM;
    if (s > contactS) {
      crashed = state.speedMps - leader.speedMps > 1.5;
      s = Math.max(contactS, state.s);
      speedMps = Math.min(speedMps, leader.speedMps);
    }
  }

  let redRunAt: StopControl | undefined;
  for (const control of route.controls) {
    if (control.s > state.s && control.s <= s && controlLightColor(control, corridor) === 'red') {
      redRunAt = control;
    }
  }

  const started = state.started || speedMps > 0.5;
  const isStopped = speedMps < dynamics.stoppedBelowMps;
  const becameStopped = state.moving && isStopped;
  const moving = speedMps > dynamics.movingAboveMps ? true : isStopped ? false : state.moving;

  const next: VehicleState = {
    s,
    speedMps,
    started,
    moving,
    tripTimeS: state.tripTimeS + (started ? dtS : 0),
    stoppedTimeS: state.stoppedTimeS + (started && isStopped ? dtS : 0),
    stops: state.stops + (becameStopped ? 1 : 0),
    ...trackSlowdowns(state, speedMps),
    redRuns: state.redRuns + (redRunAt ? 1 : 0),
    crashes: state.crashes + (crashed ? 1 : 0),
    maxSpeedMps: Math.max(state.maxSpeedMps, speedMps),
    distanceM: state.distanceM + (s - state.s),
  };

  return { state: next, redRunAt, crashed, finished: s >= route.length };
}
