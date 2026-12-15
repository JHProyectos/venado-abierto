/**
 * Tránsito de autos que no maneja el usuario (NPC). Solo se simulan los que
 * están cerca del personaje principal (el auto rojo): una "burbuja" que va con
 * él. Los que se cruzan de frente desaparecen después de pasarlo y aparecen
 * otros a lo lejos, tapados por la niebla.
 *
 * Hay dos niveles de tránsito (hora pico y liviano) y tres tipos de auto:
 * - normal: va a 53–57 km/h, alrededor de la onda de 55, subiendo y bajando
 *   unos 3–4 km/h con el tiempo, y respeta los semáforos;
 * - apurado (uno solo, no sale en hora pico): va a 80 km/h, llega antes que la onda y le toca rojo;
 * - de transversal: entra a la ruta cuando su semáforo se pone en verde.
 *
 * No sabe nada de three.js ni de Angular.
 */
import { CORRIDOR_LENGTH_M, TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import { CorridorLightState, LightColor, TravelDirection } from '../traffic-model/light-timing';
import {
  CorridorLane,
  DriveRoute,
  ROAD_LAYOUT,
  RouteSample,
  buildCorridorLaneChangeRoute,
  buildCorridorLaneRoute,
  NARROW_SECTION,
  buildDriveRoute,
  corridorLaneZAt,
  mainStopLineX,
  streetAxisX,
} from './drive-route';
import {
  DriverInput,
  LeaderAhead,
  VEHICLE_DYNAMICS,
  VehicleState,
  controlLightColor,
  followingTargetSpeed,
  extraFuelLiters,
  initialVehicleState,
  nextControlAhead,
  stepVehicle,
} from './vehicle-driving';

export type TrafficCarKind = 'normal' | 'speeder' | 'joiner';

export interface TrafficCar {
  id: number;
  kind: TrafficCarKind;
  route: DriveRoute;
  state: VehicleState;
  /** Velocidad que busca en este momento: la base más la oscilación. */
  cruiseSpeedMps: number;
  cruiseBaseMps: number;
  /** Oscilación lenta de la velocidad, como un conductor que no mantiene el pie fijo. El apurado no oscila. */
  speedSway?: { amplitudeMps: number; periodS: number; phase: number };
  /** Color de carrocería, índice en la paleta de la escena (el apurado tiene el suyo). */
  colorIndex: number;
}

/** Lo que la escena necesita para dibujar un auto del tránsito. */
export interface TrafficCarPose extends RouteSample {
  id: number;
  kind: TrafficCarKind;
  colorIndex: number;
}

/** El auto del usuario, visto desde el tránsito. */
export interface ProtagonistView {
  route: DriveRoute;
  state: VehicleState;
}

export type TrafficLevel = 'peak' | 'light' | 'empty';

/** Lo que cambia entre la hora pico y el tránsito liviano. */
export interface TrafficLevelProfile {
  /** Autos en el mismo sentido que el personaje principal (sin contar al apurado). */
  sameDirectionCars: number;
  /** Autos de frente. */
  oncomingCars: number;
  normalSpeedKmh: { min: number; max: number };
  /** Probabilidad de que entre un auto cuando una transversal cercana se pone en verde. */
  joinerChance: number;
  /** Si sale el apurado. En hora pico no: con la ruta llena no tiene dónde correr. */
  speeder: boolean;
}

export const TRAFFIC_LEVELS: Record<TrafficLevel, TrafficLevelProfile> = {
  peak: { sameDirectionCars: 20, oncomingCars: 8, normalSpeedKmh: { min: 53, max: 57 }, joinerChance: 0.35, speeder: false },
  light: { sameDirectionCars: 3, oncomingCars: 3, normalSpeedKmh: { min: 53, max: 57 }, joinerChance: 0.1, speeder: true },
  /** Sin tránsito: la ruta vacía, salvo el apurado. */
  empty: { sameDirectionCars: 0, oncomingCars: 0, normalSpeedKmh: { min: 53, max: 57 }, joinerChance: 0, speeder: true },
};

export const TRAFFIC_SETTINGS = {
  /** Hasta dónde se simula adelante y atrás del personaje principal. */
  aheadWindowM: 650,
  behindWindowM: 250,
  sameDirectionSpawnAheadM: { min: 420, max: 560 },
  oncomingSpawnAheadM: { min: 450, max: 650 },
  /** Un auto de frente desaparece cuando quedó esta distancia atrás del personaje principal. */
  oncomingRemoveBehindM: 30,
  /**
   * Metros antes del cierre del carril derecho (yendo al sur, entre Sarmiento y
   * 2 de abril) desde los que los autos de los dos carriles se acomodan uno y
   * uno. Empieza pasando el cruce de Sarmiento: los que esperan el verde ahí
   * siguen en dos filas.
   */
  mergeApproachM: 60,
  /** Espacio libre que necesita un carril para que aparezca un auto. */
  laneClearanceM: 30,
  speederSpeedKmh: 80,
  /** Cuánto sube y baja la velocidad de los autos normales alrededor de la suya, y en cuántos segundos. */
  speedSwayKmh: { min: 2.5, max: 4 },
  speedSwayPeriodS: { min: 20, max: 45 },
  /** Segundos entre apariciones para mantener la cantidad de autos. */
  spawnIntervalS: 0.6,
  /** Cantidad de colores de la paleta de autos normales en la escena. */
  normalColorCount: 8,
} as const;

/** Un auto que ocupa un carril de la ruta en este instante. */
interface LaneOccupant {
  direction: TravelDirection;
  lane: CorridorLane;
  /** Avance en su sentido: x hacia el norte, -x hacia el sur. */
  progress: number;
  speedMps: number;
  /** El auto; falta en el personaje principal. */
  car?: TrafficCar;
  /**
   * true cuando el auto todavía va por el otro carril pero se lo cuenta en este
   * porque su carril se cierra adelante: los de este carril le dejan lugar.
   */
  virtual: boolean;
}

/** Dónde está el personaje principal, en el sentido en que viaja. */
interface ProtagonistFrame {
  direction: TravelDirection;
  progress: number;
  onCorridor: boolean;
  x: number;
}

export interface TrafficStepEvents {
  /** Calle donde el personaje principal alcanzó al apurado (solo la primera vez). */
  caughtSpeederAt?: string;
}

export type SpeederResult = { speederStops: number; speederSlowdowns: number; speederExtraFuelL: number; speederMaxKmh: number; speederAvgKmh: number } & (
  | { winner: 'speeder'; secondsAhead: number }
  | { winner: 'protagonist'; metersLeft: number }
);

const NPC_INPUT: DriverInput = { accelerate: false, brake: false, cruise: false, autopilot: true };

function oppositeDirection(direction: TravelDirection): TravelDirection {
  return direction === 'north' ? 'south' : 'north';
}

function progressAlong(x: number, direction: TravelDirection): number {
  return direction === 'north' ? x : -x;
}

function xFromProgress(progress: number, direction: TravelDirection): number {
  return direction === 'north' ? progress : -progress;
}

/**
 * Distancia máxima entre el centro del auto y el de un carril para contarlo en
 * ese carril: alcanza con que la carrocería lo pise. Un auto que cambia de
 * carril, o que va por el tramo de un solo carril, ocupa los dos.
 */
const LANE_MEMBERSHIP_M = 2.4;

/** Ángulo máximo (como coseno) con la ruta para contar que un punto circula por ella. */
const CORRIDOR_HEADING_MIN_COS = 0.95;

/**
 * Para la cola de un auto que dobla, el ángulo puede ser mucho mayor: mientras
 * la cola pise el carril, lo decide la distancia al centro.
 */
const TURNING_TAIL_HEADING_MIN_COS = 0.5;

/** Media carrocería: de la cola al centro del auto. */
const CAR_HALF_LENGTH_M = VEHICLE_DYNAMICS.bumperToBumperM / 2;

/** Carriles de la ruta que ocupa un punto, si está circulando por la ruta. */
function corridorLanesAt(
  sample: RouteSample,
  minCos: number = CORRIDOR_HEADING_MIN_COS,
): { direction: TravelDirection; lane: CorridorLane }[] {
  const along = Math.cos(sample.heading);
  if (Math.abs(along) < minCos) return [];
  const direction: TravelDirection = along > 0 ? 'north' : 'south';
  return (['right', 'left'] as const)
    .filter((lane) => Math.abs(sample.z - corridorLaneZAt(direction, lane, sample.x)) < LANE_MEMBERSHIP_M)
    .map((lane) => ({ direction, lane }));
}

/** De los dos carriles, el que tiene el punto más cerca; si empatan, el derecho. */
function nearestLane(direction: TravelDirection, sample: RouteSample): CorridorLane {
  const distanceTo = (lane: CorridorLane) => Math.abs(sample.z - corridorLaneZAt(direction, lane, sample.x));
  return distanceTo('left') < distanceTo('right') ? 'left' : 'right';
}

/** Yendo al sur, el carril derecho se cierra en Sarmiento: true si en x ya hay que acomodarse para entrar al izquierdo. */
function isApproachingLaneClosure(direction: TravelDirection, x: number): boolean {
  const closureEndX = NARROW_SECTION.endX + NARROW_SECTION.taperLengthM;
  return direction === 'south' && x > NARROW_SECTION.endX && x <= closureEndX + TRAFFIC_SETTINGS.mergeApproachM;
}

/**
 * Lugares que ocupa un auto en los carriles de la ruta. Si va por el carril
 * derecho hacia el cierre de Sarmiento, también se lo anota (virtual) en el
 * izquierdo, así los dos carriles se intercalan antes de que se junten.
 */
export function occupantEntries(route: DriveRoute, state: VehicleState, car?: TrafficCar): LaneOccupant[] {
  const sample = route.sampleAt(state.s);
  let lanes = corridorLanesAt(sample);
  let progress = (direction: TravelDirection) => progressAlong(sample.x, direction);
  if (lanes.length === 0) {
    // Doblando hacia una transversal: el centro ya salió del carril, pero mientras
    // la cola lo siga pisando los de atrás lo tienen que ver (y no atravesarlo).
    const tail = route.sampleAt(state.s - CAR_HALF_LENGTH_M);
    lanes = corridorLanesAt(tail, TURNING_TAIL_HEADING_MIN_COS);
    if (lanes.length === 0) return [];
    progress = (direction) => progressAlong(tail.x, direction) + CAR_HALF_LENGTH_M;
  }
  const direction = lanes[0].direction;
  const base = { direction, progress: progress(direction), speedMps: state.speedMps, car };
  const entries: LaneOccupant[] = lanes.map(({ lane }) => ({ ...base, lane, virtual: false }));
  const isInLeftLane = lanes.some(({ lane }) => lane === 'left');
  if (!isInLeftLane && isApproachingLaneClosure(direction, sample.x)) entries.push({ ...base, lane: 'left', virtual: true });
  return entries;
}

function nearestStreetName(x: number): string {
  let best = 0;
  TRANSVERSAL_STREETS.forEach((_, i) => {
    if (Math.abs(streetAxisX(i) - x) < Math.abs(streetAxisX(best) - x)) best = i;
  });
  return TRANSVERSAL_STREETS[best].name;
}

/** Metros en que el apurado se pasa de carril. */
const SPEEDER_LANE_CHANGE_M = 25;
/** Segundos mínimos entre un cambio de carril del apurado y el siguiente: no zigzaguea. */
const SPEEDER_LANE_CHANGE_COOLDOWN_S = 5;

/** Metros en que el personaje principal se pasa de carril. */
export const PROTAGONIST_LANE_CHANGE_M = 30;
/** Metros libres que tienen que quedar entre paragolpes con el auto del otro carril al cambiar. */
const PROTAGONIST_LANE_CHANGE_CLEARANCE_M = 1;
/** Por debajo de esta velocidad no se puede cambiar de carril. */
const PROTAGONIST_LANE_CHANGE_MIN_SPEED_MPS = 2;

const CORRIDOR_MIN_X = -ROAD_LAYOUT.corridorRunout + 10;
const CORRIDOR_MAX_X = CORRIDOR_LENGTH_M + ROAD_LAYOUT.corridorRunout - 10;

export class TrafficSimulation {
  private cars: TrafficCar[] = [];
  private nextCarId = 1;
  private secondsSinceSpawn = 0;
  private previousTransversal: LightColor[] | null = null;
  private speeder?: TrafficCar;
  private speederSpawned = false;
  private speederWasAhead = false;
  private speederCaught = false;
  private speederFinishedAtS?: number;
  /** Paradas del apurado; se guardan aparte porque su estado se reinicia al cambiar de carril. */
  private speederStops = 0;
  private speederSlowdowns = 0;
  private speederExtraFuelL = 0;
  private speederMaxSpeedMps = 0;
  private speederDistanceM = 0;
  private speederTimeS = 0;
  private speederLaneChangeCooldownS = 0;
  private yieldCooldownS = 0;

  private readonly profile: TrafficLevelProfile;

  constructor(
    level: TrafficLevel = 'peak',
    private readonly random: () => number = Math.random,
  ) {
    this.profile = TRAFFIC_LEVELS[level];
  }

  /** Llena la burbuja alrededor del personaje principal antes de arrancar. */
  populate(protagonist: ProtagonistView, corridor: CorridorLightState): void {
    const frame = this.protagonistFrame(protagonist);
    const occupants = this.laneOccupants(protagonist);
    const settings = { ...TRAFFIC_SETTINGS, ...this.profile };
    for (let attempt = 0; attempt < 200 && this.countSameDirection(frame) < settings.sameDirectionCars; attempt++) {
      const offset = -settings.behindWindowM + 50 + this.random() * (settings.aheadWindowM - 150 + settings.behindWindowM - 50);
      this.trySpawnOnCorridor(frame.direction, this.randomLane(), xFromProgress(frame.progress + offset, frame.direction), 'normal', corridor, occupants);
    }
    for (let attempt = 0; attempt < 200 && this.countOncoming(frame) < settings.oncomingCars; attempt++) {
      const offset = 40 + this.random() * (settings.oncomingSpawnAheadM.max - 40);
      const x = xFromProgress(frame.progress + offset, frame.direction);
      this.trySpawnOnCorridor(oppositeDirection(frame.direction), this.randomLane(), x, 'normal', corridor, occupants);
    }
    this.trySpawnSpeeder(protagonist, frame, corridor, occupants);
    this.previousTransversal = [...corridor.transversal];
  }

  /** Auto que tiene adelante el personaje principal, para que el piloto automático lo respete. */
  leaderForProtagonist(protagonist: ProtagonistView): LeaderAhead | undefined {
    const occupants = this.laneOccupants(protagonist);
    return this.leaderOf(occupants.filter((occupant) => !occupant.car), occupants);
  }

  step(dtS: number, protagonist: ProtagonistView, corridor: CorridorLightState, timeS: number): TrafficStepEvents {
    const events: TrafficStepEvents = {};
    const occupants = this.laneOccupants(protagonist);
    const occupantOf = new Map<TrafficCar, LaneOccupant[]>();
    for (const occupant of occupants) {
      if (occupant.car) occupantOf.set(occupant.car, [...(occupantOf.get(occupant.car) ?? []), occupant]);
    }

    this.speederLaneChangeCooldownS -= dtS;
    this.speederOvertakeIfBlocked(corridor, occupants, occupantOf);
    this.yieldCooldownS -= dtS;
    if (this.speederLaneChangeCooldownS <= 0) this.slowCarYieldsToSpeeder(occupants, occupantOf);

    const finished = new Set<TrafficCar>();
    for (const car of this.cars) {
      const leader = this.leaderOf(occupantOf.get(car) ?? [], occupants);
      if (car.speedSway) {
        const { amplitudeMps, periodS, phase } = car.speedSway;
        car.cruiseSpeedMps = car.cruiseBaseMps + amplitudeMps * Math.sin((2 * Math.PI * timeS) / periodS + phase);
      }
      const result = stepVehicle(car.state, NPC_INPUT, car.route, corridor, dtS, car.cruiseSpeedMps, leader, car === this.speeder);
      if (car === this.speeder) {
        if (result.state.stops > car.state.stops) this.speederStops++;
        if (result.state.slowdowns > car.state.slowdowns) this.speederSlowdowns++;
        this.speederExtraFuelL += extraFuelLiters(result.state) - extraFuelLiters(car.state);
        this.speederMaxSpeedMps = Math.max(this.speederMaxSpeedMps, result.state.speedMps);
        this.speederDistanceM += ((car.state.speedMps + result.state.speedMps) / 2) * dtS;
        this.speederTimeS += dtS;
      }
      car.state = result.state;
      if (result.finished) {
        finished.add(car);
        if (car === this.speeder) this.speederFinishedAtS = timeS;
      }
    }

    const frame = this.protagonistFrame(protagonist);
    this.cars = this.cars.filter((car) => !finished.has(car) && !this.isOutsideBubble(car, frame));
    if (this.speeder && !this.cars.includes(this.speeder)) this.speeder = undefined;

    const freshOccupants = this.laneOccupants(protagonist);
    this.secondsSinceSpawn += dtS;
    if (this.secondsSinceSpawn >= TRAFFIC_SETTINGS.spawnIntervalS) {
      this.secondsSinceSpawn = 0;
      this.keepBubbleFull(frame, corridor, freshOccupants);
    }
    this.spawnJoiners(protagonist, frame, corridor, freshOccupants);
    this.trySpawnSpeeder(protagonist, frame, corridor, freshOccupants);

    const caughtAt = this.checkSpeederCaught(frame);
    if (caughtAt) events.caughtSpeederAt = caughtAt;
    return events;
  }

  /**
   * Flujo en el sentido del personaje principal, en autos por hora:
   * q = densidad × velocidad media de los autos sobre sus carriles dentro de
   * la burbuja (sin contarlo a él). El sentido contrario no se mide: no cambia
   * cómo avanza el personaje principal.
   */
  flowPerHour(protagonist: ProtagonistView): number {
    const frame = this.protagonistFrame(protagonist);
    // Tramo de la burbuja, recortado a la ruta simulada (x entre los extremos).
    const xA = xFromProgress(frame.progress - TRAFFIC_SETTINGS.behindWindowM, frame.direction);
    const xB = xFromProgress(frame.progress + TRAFFIC_SETTINGS.aheadWindowM, frame.direction);
    const fromX = Math.max(Math.min(xA, xB), CORRIDOR_MIN_X);
    const toX = Math.min(Math.max(xA, xB), CORRIDOR_MAX_X);
    const lengthKm = (toX - fromX) / 1000;
    if (lengthKm <= 0.05) return 0;
    // Un auto puede ocupar dos carriles a la vez: se lo cuenta una sola vez.
    const speedOfCarInside = new Map<TrafficCar, number>();
    for (const occupant of this.laneOccupants(protagonist)) {
      if (!occupant.car || occupant.virtual || occupant.direction !== frame.direction) continue;
      const x = xFromProgress(occupant.progress, occupant.direction);
      if (x >= fromX && x <= toX) speedOfCarInside.set(occupant.car, occupant.speedMps);
    }
    const count = speedOfCarInside.size;
    if (count === 0) return 0;
    const meanSpeedKmh = ([...speedOfCarInside.values()].reduce((sum, speed) => sum + speed, 0) / count) * 3.6;
    return (count / lengthKm) * meanSpeedKmh;
  }

  poses(): TrafficCarPose[] {
    return this.cars.map((car) => ({ ...car.route.sampleAt(car.state.s), id: car.id, kind: car.kind, colorIndex: car.colorIndex }));
  }

  /** Quién llegó primero, si hubo apurado. Se pide cuando el personaje principal termina. */
  speederResult(protagonistFinishedAtS: number): SpeederResult | undefined {
    if (!this.speederSpawned) return undefined;
    if (this.speederFinishedAtS !== undefined) {
      return { winner: 'speeder', secondsAhead: protagonistFinishedAtS - this.speederFinishedAtS, speederStops: this.speederStops, speederSlowdowns: this.speederSlowdowns, speederExtraFuelL: this.speederExtraFuelL, speederMaxKmh: this.speederMaxSpeedMps * 3.6, speederAvgKmh: this.speederTimeS > 0 ? (this.speederDistanceM / this.speederTimeS) * 3.6 : 0 };
    }
    if (!this.speeder) return undefined;
    return { winner: 'protagonist', metersLeft: this.speeder.route.length - this.speeder.state.s, speederStops: this.speederStops, speederSlowdowns: this.speederSlowdowns, speederExtraFuelL: this.speederExtraFuelL, speederMaxKmh: this.speederMaxSpeedMps * 3.6, speederAvgKmh: this.speederTimeS > 0 ? (this.speederDistanceM / this.speederTimeS) * 3.6 : 0 };
  }

  // ---------- Posiciones y carriles ----------

  private protagonistFrame(protagonist: ProtagonistView): ProtagonistFrame {
    const sample = protagonist.route.sampleAt(protagonist.state.s);
    const direction = protagonist.route.entry.direction;
    return {
      direction,
      progress: progressAlong(sample.x, direction),
      onCorridor: corridorLanesAt(sample).length > 0,
      x: sample.x,
    };
  }

  private laneOccupants(protagonist: ProtagonistView): LaneOccupant[] {
    const occupants: LaneOccupant[] = [];
    occupants.push(...occupantEntries(protagonist.route, protagonist.state));
    this.cars.forEach((car) => occupants.push(...occupantEntries(car.route, car.state, car)));
    return occupants;
  }

  /**
   * El auto más cercano adelante, en cualquiera de los carriles que ocupa el
   * auto (`selfEntries` son sus lugares en la lista de ocupantes).
   */
  private leaderOf(selfEntries: LaneOccupant[], occupants: LaneOccupant[]): LeaderAhead | undefined {
    let leader: LeaderAhead | undefined;
    for (const self of selfEntries) {
      for (const other of occupants) {
        if (selfEntries.includes(other) || (self.car !== undefined && other.car === self.car) || other.direction !== self.direction || other.lane !== self.lane) continue;
        const gapM = other.progress - self.progress;
        if (gapM <= 0.01) continue;
        if (!leader || gapM < leader.gapM) {
          leader = { gapM, speedMps: other.speedMps, physical: !self.virtual && !other.virtual };
        }
      }
    }
    return leader;
  }

  private isLaneFree(direction: TravelDirection, lane: CorridorLane, progress: number, occupants: LaneOccupant[], behindM: number, aheadM: number): boolean {
    return !occupants.some(
      (occupant) =>
        occupant.direction === direction &&
        occupant.lane === lane &&
        occupant.progress > progress - behindM &&
        occupant.progress < progress + aheadM,
    );
  }

  private carX(car: TrafficCar): number {
    return car.route.sampleAt(car.state.s).x;
  }

  private countSameDirection(frame: ProtagonistFrame): number {
    return this.cars.filter((car) => car.kind !== 'speeder' && car.route.entry.direction === frame.direction).length;
  }

  private countOncoming(frame: ProtagonistFrame): number {
    return this.cars.filter((car) => car.route.entry.direction !== frame.direction).length;
  }

  private isOutsideBubble(car: TrafficCar, frame: ProtagonistFrame): boolean {
    if (car === this.speeder) return false;
    const offset = progressAlong(this.carX(car), frame.direction) - frame.progress;
    if (car.route.entry.direction === frame.direction) {
      return offset > TRAFFIC_SETTINGS.aheadWindowM || offset < -TRAFFIC_SETTINGS.behindWindowM;
    }
    return offset < -TRAFFIC_SETTINGS.oncomingRemoveBehindM || offset > TRAFFIC_SETTINGS.aheadWindowM + 100;
  }

  // ---------- Apariciones ----------

  private randomLane(): CorridorLane {
    return this.random() < 0.5 ? 'right' : 'left';
  }

  private randomBetween(range: { min: number; max: number }): number {
    return range.min + this.random() * (range.max - range.min);
  }

  /** Velocidad con la que aparece un auto: la de crucero, salvo que tenga que ir frenando por un semáforo o por otro auto. */
  private safeInitialSpeed(route: DriveRoute, s: number, cruiseSpeedMps: number, corridor: CorridorLightState, leader?: LeaderAhead): number {
    let speed = cruiseSpeedMps;
    const control = nextControlAhead(route, s);
    if (control && controlLightColor(control, corridor) !== 'green') {
      const distanceToStop = control.s - VEHICLE_DYNAMICS.stopMarginM - s;
      speed = distanceToStop <= 0 ? 0 : Math.min(speed, Math.sqrt(2 * VEHICLE_DYNAMICS.comfortableBrakingMps2 * distanceToStop));
    }
    if (leader) speed = Math.min(speed, followingTargetSpeed(speed, leader));
    return speed;
  }

  private addCar(kind: TrafficCarKind, route: DriveRoute, s: number, speedMps: number, cruiseSpeedMps: number): TrafficCar {
    const car: TrafficCar = {
      id: this.nextCarId++,
      kind,
      route,
      state: { ...initialVehicleState(), s, speedMps, started: true, moving: speedMps > VEHICLE_DYNAMICS.movingAboveMps },
      cruiseSpeedMps,
      cruiseBaseMps: cruiseSpeedMps,
      speedSway:
        kind === 'speeder'
          ? undefined
          : {
              amplitudeMps: this.randomBetween(TRAFFIC_SETTINGS.speedSwayKmh) / 3.6,
              periodS: this.randomBetween(TRAFFIC_SETTINGS.speedSwayPeriodS),
              phase: this.random() * 2 * Math.PI,
            },
      colorIndex: Math.floor(this.random() * TRAFFIC_SETTINGS.normalColorCount),
    };
    this.cars.push(car);
    return car;
  }

  private trySpawnOnCorridor(
    direction: TravelDirection,
    lane: CorridorLane,
    x: number,
    kind: TrafficCarKind,
    corridor: CorridorLightState,
    occupants: LaneOccupant[],
    cruiseSpeedMps = this.randomBetween(this.profile.normalSpeedKmh) / 3.6,
    speedMps?: number,
  ): TrafficCar | undefined {
    if (x < CORRIDOR_MIN_X || x > CORRIDOR_MAX_X) return undefined;
    const route = buildCorridorLaneRoute(direction, lane, x);
    const entries = occupantEntries(route, initialVehicleState());
    const clearance = TRAFFIC_SETTINGS.laneClearanceM;
    const isFree = entries.every((entry) =>
      this.isLaneFree(entry.direction, entry.lane, entry.progress, occupants, clearance, clearance),
    );
    if (entries.length === 0 || !isFree) return undefined;

    const leader = this.leaderOf(entries, occupants);
    const initialSpeed = Math.min(speedMps ?? cruiseSpeedMps, this.safeInitialSpeed(route, 0, cruiseSpeedMps, corridor, leader));
    const car = this.addCar(kind, route, 0, initialSpeed, cruiseSpeedMps);
    occupants.push(...entries.map((entry) => ({ ...entry, speedMps: initialSpeed, car })));
    return car;
  }

  /** Repone los autos que salieron de la burbuja, adelante y lejos. */
  private keepBubbleFull(frame: ProtagonistFrame, corridor: CorridorLightState, occupants: LaneOccupant[]): void {
    const settings = { ...TRAFFIC_SETTINGS, ...this.profile };
    if (this.countSameDirection(frame) < settings.sameDirectionCars) {
      const offset = this.randomBetween(settings.sameDirectionSpawnAheadM);
      this.trySpawnOnCorridor(frame.direction, this.randomLane(), xFromProgress(frame.progress + offset, frame.direction), 'normal', corridor, occupants);
    }
    if (this.countOncoming(frame) < settings.oncomingCars) {
      const offset = this.randomBetween(settings.oncomingSpawnAheadM);
      const x = xFromProgress(frame.progress + offset, frame.direction);
      this.trySpawnOnCorridor(oppositeDirection(frame.direction), this.randomLane(), x, 'normal', corridor, occupants);
    }
  }

  /** El apurado sale por el carril izquierdo, un poco atrás del personaje principal, cuando este ya está en la ruta. */
  private trySpawnSpeeder(protagonist: ProtagonistView, frame: ProtagonistFrame, corridor: CorridorLightState, occupants: LaneOccupant[]): void {
    if (!this.profile.speeder || this.speederSpawned || !frame.onCorridor) return;
    const speederSpeedMps = TRAFFIC_SETTINGS.speederSpeedKmh / 3.6;
    for (const offset of [-20, -35, -50, 30]) {
      // Atrás solo si no queda un semáforo entre el apurado y el personaje principal.
      const spawnProgress = frame.progress + offset;
      const lineBetween = TRANSVERSAL_STREETS.some((_, i) => {
        const lineProgress = progressAlong(mainStopLineX(i, frame.direction), frame.direction);
        return lineProgress > spawnProgress && lineProgress < frame.progress;
      });
      if (lineBetween) continue;
      const x = xFromProgress(spawnProgress, frame.direction);
      const car = this.trySpawnOnCorridor(frame.direction, 'left', x, 'speeder', corridor, occupants, speederSpeedMps, protagonist.state.speedMps);
      if (car) {
        this.speeder = car;
        this.speederSpawned = true;
        return;
      }
    }
  }

  /**
   * Cuando una transversal cercana se pone en verde, a veces entra un auto a la
   * ruta desde ahí (dobla a la derecha o a la izquierda).
   */
  private spawnJoiners(protagonist: ProtagonistView, frame: ProtagonistFrame, corridor: CorridorLightState, occupants: LaneOccupant[]): void {
    const previous = this.previousTransversal;
    this.previousTransversal = [...corridor.transversal];
    if (!previous) return;

    const entry = protagonist.route.entry;
    const lastIndex = TRANSVERSAL_STREETS.length - 1;
    corridor.transversal.forEach((color, streetIndex) => {
      if (color !== 'green' || previous[streetIndex] === 'green') return;
      // La transversal por la que entra el personaje principal queda para él.
      if (entry.kind === 'transversal' && entry.streetIndex === streetIndex && !frame.onCorridor) return;
      if (this.random() >= this.profile.joinerChance) return;

      const offset = progressAlong(streetAxisX(streetIndex), frame.direction) - frame.progress;
      const direction: TravelDirection = this.random() < 0.5 ? frame.direction : oppositeDirection(frame.direction);
      const isNearby = direction === frame.direction ? offset > -100 && offset < 450 : offset > 80 && offset < 550;
      if (!isNearby) return;
      if ((direction === 'north' && streetIndex === lastIndex) || (direction === 'south' && streetIndex === 0)) return;

      const street = TRANSVERSAL_STREETS[streetIndex];
      const sides = (['north', 'south'] as const).filter((side) => street.lights[side]);
      if (sides.length === 0) return;
      const side = sides[Math.floor(this.random() * sides.length)];

      // Entra al carril derecho del sentido elegido: tiene que estar libre cerca del cruce.
      const joinProgress = progressAlong(streetAxisX(streetIndex), direction);
      if (!this.isLaneFree(direction, 'right', joinProgress, occupants, 15, 35)) return;

      const route = buildDriveRoute({ kind: 'transversal', streetIndex, side, direction });
      const transversalStop = route.controls.find((control) => control.light.kind === 'transversal');
      if (!transversalStop) return;
      this.addCar('joiner', route, Math.max(transversalStop.s - 25, 0), 8, this.randomBetween(this.profile.normalSpeedKmh) / 3.6);
    });
  }

  /**
   * Si el apurado queda atrás de un auto más lento, se pasa al otro carril
   * (si está libre). No lo hace cuando ya va frenando para un semáforo.
   */
  private speederOvertakeIfBlocked(
    corridor: CorridorLightState,
    occupants: LaneOccupant[],
    occupantOf: Map<TrafficCar, LaneOccupant[]>,
  ): void {
    const car = this.speeder;
    if (!car || this.speederLaneChangeCooldownS > 0) return;
    const entries = occupantOf.get(car) ?? [];
    const physicalEntries = entries.filter((entry) => !entry.virtual);
    // Solo desde un carril bien definido (no mientras cambia ni en el tramo de un carril).
    if (physicalEntries.length !== 1) return;
    const self = physicalEntries[0];
    const x = this.carX(car);
    const changeEndX = x + (self.direction === 'north' ? 1 : -1) * SPEEDER_LANE_CHANGE_M;
    const closureEndX = NARROW_SECTION.endX + NARROW_SECTION.taperLengthM;
    if (Math.min(x, changeEndX) < closureEndX) return;
    const leader = this.leaderOf(entries, occupants);
    // Quiere ir a su velocidad: apenas lo frena alguien más lento, busca por dónde pasar.
    if (!leader || leader.gapM > 90 || leader.speedMps > car.cruiseBaseMps - 1.5) return;
    const control = nextControlAhead(car.route, car.state.s);
    if (control && control.s - car.state.s < 45 && controlLightColor(control, corridor) !== 'green') return;
    const otherLane: CorridorLane = self.lane === 'left' ? 'right' : 'left';
    // Yendo al sur no se pasa a un carril que se está por cerrar.
    if (otherLane === 'right' && isApproachingLaneClosure(self.direction, changeEndX)) return;
    // En el otro carril: nadie pegado atrás que vaya más rápido y nadie adelante tan cerca que lo vuelva a frenar.
    const blockedInOtherLane = occupants.some((other) => {
      if (other.direction !== self.direction || other.lane !== otherLane) return false;
      const gapM = other.progress - self.progress;
      const closingMps = car.state.speedMps - other.speedMps;
      // Temerario: se mete por huecos chicos, a un largo de auto del que va al lado.
      if (gapM >= 0) return gapM < 8 + Math.max(closingMps, 0) * 0.8;
      return -gapM < 7 + Math.max(-closingMps, 0) * 2.5;
    });
    if (blockedInOtherLane) return;

    car.route = buildCorridorLaneChangeRoute(self.direction, otherLane, x, SPEEDER_LANE_CHANGE_M);
    car.state = { ...car.state, s: 0 };
    this.speederLaneChangeCooldownS = SPEEDER_LANE_CHANGE_COOLDOWN_S;
  }

  /**
   * Como en la vida real: si el apurado viene pegado atrás de un auto lento por
   * el carril izquierdo y no puede pasar, ese auto se corre al carril derecho
   * (si lo tiene libre) para dejarlo pasar.
   */
  private slowCarYieldsToSpeeder(occupants: LaneOccupant[], occupantOf: Map<TrafficCar, LaneOccupant[]>): void {
    const speeder = this.speeder;
    if (!speeder || this.yieldCooldownS > 0) return;
    const speederEntries = (occupantOf.get(speeder) ?? []).filter((entry) => !entry.virtual);
    if (speederEntries.length !== 1 || speederEntries[0].lane !== 'left') return;
    const self = speederEntries[0];

    let ahead: LaneOccupant | undefined;
    for (const other of occupants) {
      if (!other.car || other.car === speeder || other.virtual || other.direction !== self.direction || other.lane !== 'left') continue;
      const gapM = other.progress - self.progress;
      if (gapM > 0 && (!ahead || gapM < ahead.progress - self.progress)) ahead = other;
    }
    const slow = ahead?.car;
    if (!ahead || !slow || slow.kind !== 'normal' || ahead.progress - self.progress > 70) return;
    if (ahead.speedMps > speeder.cruiseBaseMps - 1.5) return;

    const slowEntries = (occupantOf.get(slow) ?? []).filter((entry) => !entry.virtual);
    if (slowEntries.length !== 1) return;
    const x = this.carX(slow);
    const changeEndX = x + (self.direction === 'north' ? 1 : -1) * SPEEDER_LANE_CHANGE_M;
    // Ni en el tramo de un carril ni hacia un carril que se está por cerrar.
    if (Math.min(x, changeEndX) < NARROW_SECTION.endX + NARROW_SECTION.taperLengthM) return;
    if (isApproachingLaneClosure(self.direction, changeEndX)) return;
    if (!this.isLaneFree(self.direction, 'right', ahead.progress, occupants, 22, 30)) return;

    slow.route = buildCorridorLaneChangeRoute(self.direction, 'right', x, SPEEDER_LANE_CHANGE_M);
    slow.state = { ...slow.state, s: 0 };
    this.yieldCooldownS = 3;
  }

  /**
   * Cambio de carril del personaje principal hacia `toward` (izquierda o derecha).
   * Devuelve el recorrido nuevo, que arranca en su posición (hay que poner `s` en 0),
   * o el motivo por el que no se puede.
   */
  protagonistLaneChange(protagonist: ProtagonistView, toward: CorridorLane): { route: DriveRoute } | { blocked: string } {
    const { route, state } = protagonist;
    const sample = route.sampleAt(state.s);
    const lanes = corridorLanesAt(sample);
    if (lanes.length === 0) return { blocked: 'Todavía no estás en la ruta' };
    // Se puede cambiar desde que empieza a abrirse el segundo carril, no recién cuando termina el ensanche.
    const twoLanesFromX = NARROW_SECTION.endX;
    if (sample.x < twoLanesFromX) return { blocked: 'Acá hay un solo carril' };
    // En el ensanche los dos carriles se superponen: va por el que tiene más cerca (si empatan, el derecho).
    const { direction } = lanes[0];
    const lane = lanes.length === 1 ? lanes[0].lane : nearestLane(direction, sample);
    if (lane === toward) return { blocked: toward === 'left' ? 'Ya vas por el carril izquierdo' : 'Ya vas por el carril derecho' };
    if (state.speedMps < PROTAGONIST_LANE_CHANGE_MIN_SPEED_MPS) return { blocked: 'Para cambiar de carril tenés que ir en movimiento' };

    const sign = direction === 'north' ? 1 : -1;
    const changeEndX = sample.x + sign * PROTAGONIST_LANE_CHANGE_M;
    if (Math.min(sample.x, changeEndX) < twoLanesFromX) return { blocked: 'Acá hay un solo carril' };
    if (toward === 'right' && isApproachingLaneClosure(direction, changeEndX)) return { blocked: 'El carril derecho se cierra más adelante' };
    // No en la esquina: la línea de frenado quedaría dentro del cambio.
    const control = nextControlAhead(route, state.s);
    if (control && control.s - state.s < PROTAGONIST_LANE_CHANGE_M + 2) return { blocked: 'No cambies de carril en la esquina' };

    const progress = progressAlong(sample.x, direction);
    const occupied = this.laneOccupants(protagonist).some((other) => {
      if (!other.car || other.direction !== direction || other.lane !== toward) return false;
      // Alcanza con entrar sin chocar y dejar 1 m libre, adelante o atrás.
      return Math.abs(other.progress - progress) < VEHICLE_DYNAMICS.bumperToBumperM + PROTAGONIST_LANE_CHANGE_CLEARANCE_M;
    });
    if (occupied) return { blocked: 'Hay un auto en el otro carril' };

    return { route: buildCorridorLaneChangeRoute(direction, toward, sample.x, PROTAGONIST_LANE_CHANGE_M) };
  }

  /** Avisa la primera vez que el personaje principal pasa al apurado. */
  private checkSpeederCaught(frame: ProtagonistFrame): string | undefined {
    if (!this.speeder || this.speederCaught || !frame.onCorridor) return undefined;
    const offset = progressAlong(this.carX(this.speeder), frame.direction) - frame.progress;
    if (offset > 10) this.speederWasAhead = true;
    if (this.speederWasAhead && offset < -2) {
      this.speederCaught = true;
      return nearestStreetName(frame.x);
    }
    return undefined;
  }
}
