/**
 * Recorrido del auto en la vista 3D: la línea que sigue, dónde están las
 * líneas de frenado y qué semáforo controla cada una.
 *
 * Ejes del mundo: x a lo largo de la ruta (x = distancia desde Chile), z
 * cruzando la ruta. El sentido norte (hacia Leoncio de la Barrera) circula por
 * z > 0 hacia +x; el sentido sur, por z < 0 hacia -x. Se maneja por la derecha.
 */
import { CORRIDOR_LENGTH_M, TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import { TravelDirection } from '../traffic-model/light-timing';

/** Medidas de la calle en metros. Las usan el recorrido y la escena. */
export const ROAD_LAYOUT = {
  /** Media franja central: sin cantero, solo una fila de lomitas amarillas. */
  medianHalfWidth: 0.3,
  laneWidth: 3.5,
  lanesPerDirection: 2,
  /** Borde exterior de cada calzada de la ruta (|z|) donde hay dos carriles por mano. */
  carriagewayEdge: 7.3,
  sidewalkEdge: 10.3,
  transversalHalfWidth: 4.5,
  /** Distancia de la línea de frenado de la ruta al eje de la transversal. */
  mainStopLineOffset: 8.5,
  /** Distancia de la línea de frenado de una transversal al borde de la calzada de la ruta. */
  transversalStopLineFromEdge: 1.5,
  /** Cuánto se extiende la ruta antes de Chile y después de Leoncio. */
  corridorRunout: 250,
  /** Largo que se dibuja de cada transversal, desde el eje de la ruta. */
  transversalLength: 170,
  /** Quien entra por una transversal arranca estos metros antes de su línea de frenado. */
  transversalEntryRunUpM: 50,
} as const;

/**
 * Desde Chile hay un solo carril por mano; la doble mano empieza a mitad de
 * cuadra entre estas dos calles.
 */
const NARROW_SECTION_WIDENS_BETWEEN = ['2 de abril', 'Sarmiento'] as const;

/** Metros en que la calzada se ensancha y el carril derecho se abre (o se cierra hacia el sur). */
const NARROW_SECTION_TAPER_M = 35;

function streetDistanceNorth(name: string): number {
  return TRANSVERSAL_STREETS.find((street) => street.name === name)!.distance.north;
}

export const NARROW_SECTION = {
  /** x donde termina la calzada angosta: el ensanche queda centrado a mitad de cuadra. */
  endX:
    (streetDistanceNorth(NARROW_SECTION_WIDENS_BETWEEN[0]) + streetDistanceNorth(NARROW_SECTION_WIDENS_BETWEEN[1])) / 2 -
    NARROW_SECTION_TAPER_M / 2,
  taperLengthM: NARROW_SECTION_TAPER_M,
} as const;

/** Cuánto se ensanchó la calzada en x: 0 en el tramo de un carril, 1 en el de dos, con una curva suave entre medio. */
export function roadWideningAt(x: number): number {
  const fraction = Math.min(Math.max((x - NARROW_SECTION.endX) / NARROW_SECTION.taperLengthM, 0), 1);
  return (1 - Math.cos(Math.PI * fraction)) / 2;
}

/** Borde exterior de la calzada de cada sentido (|z|) en x. */
export function carriagewayEdgeAt(x: number): number {
  const narrowEdge = ROAD_LAYOUT.medianHalfWidth + ROAD_LAYOUT.laneWidth;
  return narrowEdge + (ROAD_LAYOUT.carriagewayEdge - narrowEdge) * roadWideningAt(x);
}

/** En x ya hay dos carriles por mano (aunque el segundo se esté abriendo). */
export function hasTwoLanesAt(x: number): boolean {
  return roadWideningAt(x) > 0;
}

/** |z| de la línea de frenado de una transversal, que depende del ancho de la ruta en ese cruce. */
export function transversalStopLineZ(streetIndex: number): number {
  return carriagewayEdgeAt(streetAxisX(streetIndex)) + ROAD_LAYOUT.transversalStopLineFromEdge;
}

export type TransversalSide = 'north' | 'south';

export type DriveEntry =
  | { kind: 'corridor'; direction: TravelDirection }
  | { kind: 'transversal'; streetIndex: number; side: TransversalSide; direction: TravelDirection };

export type StopControlLight = { kind: 'main'; direction: TravelDirection } | { kind: 'transversal' };

export interface StopControl {
  /** Posición de la línea de frenado sobre el recorrido (m desde el inicio). */
  s: number;
  streetIndex: number;
  light: StopControlLight;
}

export interface RouteSample {
  x: number;
  z: number;
  /** Ángulo de avance en el plano xz: atan2(dz, dx). */
  heading: number;
}

/** Tramo del recorrido que hay que hacer despacio (una curva cerrada). */
export interface SpeedLimitZone {
  startS: number;
  endS: number;
  maxSpeedMps: number;
}

export interface DriveRoute {
  entry: DriveEntry;
  length: number;
  controls: StopControl[];
  /** Tramos lentos, ordenados por `startS`. */
  speedLimits: SpeedLimitZone[];
  /** Si el recorrido dobla desde la ruta a una transversal, cuál. */
  turnInto?: { streetIndex: number; side: TransversalSide };
  sampleAt(s: number): RouteSample;
}

interface Point2 {
  x: number;
  z: number;
}

/** x del eje de cada transversal. */
export function streetAxisX(streetIndex: number): number {
  return TRANSVERSAL_STREETS[streetIndex].distance.north;
}

/** x de la línea de frenado del semáforo de la ruta en un cruce, según el sentido. */
export function mainStopLineX(streetIndex: number, direction: TravelDirection): number {
  const offset = ROAD_LAYOUT.mainStopLineOffset;
  return streetAxisX(streetIndex) + (direction === 'north' ? -offset : offset);
}


function corridorEndX(direction: TravelDirection): number {
  return direction === 'north' ? CORRIDOR_LENGTH_M + ROAD_LAYOUT.corridorRunout : -ROAD_LAYOUT.corridorRunout;
}

/** Agrega un giro de 90° que sale de `start` con rumbo `from` y termina con rumbo `to`. */
function appendQuarterTurn(points: Point2[], start: Point2, from: Point2, to: Point2, radius: number): Point2 {
  const center = { x: start.x + to.x * radius, z: start.z + to.z * radius };
  const segments = 16;
  for (let k = 1; k <= segments; k++) {
    const angle = (k / segments) * (Math.PI / 2);
    points.push({
      x: center.x - to.x * radius * Math.cos(angle) + from.x * radius * Math.sin(angle),
      z: center.z - to.z * radius * Math.cos(angle) + from.z * radius * Math.sin(angle),
    });
  }
  return points[points.length - 1];
}

function buildPolylineRoute(
  entry: DriveEntry,
  points: Point2[],
  controls: StopControl[],
  extra: Pick<DriveRoute, 'speedLimits' | 'turnInto'> = { speedLimits: [] },
): DriveRoute {
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  const length = cumulative[cumulative.length - 1];

  const sampleAt = (s: number): RouteSample => {
    const clamped = Math.min(Math.max(s, 0), length);
    let low = 0;
    let high = cumulative.length - 1;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (cumulative[mid] <= clamped) low = mid;
      else high = mid;
    }
    const segmentLength = cumulative[high] - cumulative[low] || 1;
    const f = (clamped - cumulative[low]) / segmentLength;
    const a = points[low];
    const b = points[high];
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, heading: Math.atan2(b.z - a.z, b.x - a.x) };
  };

  return {
    entry,
    length,
    controls: [...controls].sort((p, q) => p.s - q.s),
    speedLimits: [...extra.speedLimits].sort((p, q) => p.startS - q.startS),
    turnInto: extra.turnInto,
    sampleAt,
  };
}

/** Largo de la polilínea hasta el punto `target` (que tiene que estar en `points`). */
function lengthUpTo(points: Point2[], target: Point2): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) {
    s += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    if (points[i] === target) break;
  }
  return s;
}

/** Semáforos de la ruta que quedan por delante de `fromX`, con su posición sobre el recorrido. */
function mainControlsAhead(direction: TravelDirection, fromX: number, sAtFromX: number): StopControl[] {
  const controls: StopControl[] = [];
  TRANSVERSAL_STREETS.forEach((_, streetIndex) => {
    const stopX = mainStopLineX(streetIndex, direction);
    const ahead = direction === 'north' ? stopX - fromX : fromX - stopX;
    if (ahead > 0) {
      controls.push({ s: sAtFromX + ahead, streetIndex, light: { kind: 'main', direction } });
    }
  });
  return controls;
}

export function buildDriveRoute(entry: DriveEntry): DriveRoute {
  if (entry.kind === 'corridor') {
    const startX = entry.direction === 'north' ? -150 : CORRIDOR_LENGTH_M + 150;
    const points = corridorLanePoints(entry.direction, 'right', startX);
    return buildPolylineRoute(entry, points, mainControlsAhead(entry.direction, startX, 0));
  }

  const { streetIndex, side, direction } = entry;
  const axisX = streetAxisX(streetIndex);
  // Del lado norte (z < 0) se entra avanzando hacia +z; del lado sur, hacia -z.
  const approach: Point2 = side === 'north' ? { x: 0, z: 1 } : { x: 0, z: -1 };
  const stopZ = side === 'north' ? -transversalStopLineZ(streetIndex) : transversalStopLineZ(streetIndex);
  const startZ = stopZ - approach.z * ROAD_LAYOUT.transversalEntryRunUpM;
  const exit: Point2 = { x: direction === 'north' ? 1 : -1, z: 0 };
  // Ningún cruce cae en el ensanche: el carril del cruce es el del lugar donde se entra.
  const laneZ = corridorLaneZAt(direction, 'right', axisX);

  const points: Point2[] = [{ x: axisX, z: startZ }];
  const stopLine = { x: axisX, z: stopZ };
  points.push(stopLine);
  const transversalControl: StopControl = {
    s: Math.abs(stopZ - startZ),
    streetIndex,
    light: { kind: 'transversal' },
  };

  // Giro a la derecha: a la calzada cercana. Giro a la izquierda: cruza la otra calzada.
  const nearSide = (side === 'north' && direction === 'south') || (side === 'south' && direction === 'north');
  const radius = nearSide ? Math.abs(laneZ - stopZ) : 6;
  let turnStart = stopLine;
  if (!nearSide) {
    turnStart = { x: axisX, z: laneZ - approach.z * radius };
    points.push(turnStart);
  }
  const joinPoint = appendQuarterTurn(points, turnStart, approach, exit, radius);
  points.push(...corridorLanePoints(direction, 'right', joinPoint.x).slice(1));

  const sAtJoin = lengthUpTo(points, joinPoint);
  const controls = [transversalControl, ...mainControlsAhead(direction, joinPoint.x, sAtJoin)];
  return buildPolylineRoute(entry, points, controls);
}

export type CorridorLane = 'right' | 'left';

/**
 * z del centro de un carril de la ruta en x. El derecho es por donde va el
 * personaje principal. En el tramo de un carril, los dos coinciden en el único
 * carril, junto a las lomitas; en el ensanche, el derecho se va abriendo.
 */
export function corridorLaneZAt(direction: TravelDirection, lane: CorridorLane, x: number): number {
  const { medianHalfWidth, laneWidth } = ROAD_LAYOUT;
  const insideLaneZ = medianHalfWidth + laneWidth / 2;
  const distanceFromCenter = lane === 'left' ? insideLaneZ : insideLaneZ + laneWidth * roadWideningAt(x);
  return direction === 'north' ? distanceFromCenter : -distanceFromCenter;
}

/** Puntos de un carril de la ruta desde `fromX` hasta el final, con la curva del ensanche si la cruza. */
function corridorLanePoints(direction: TravelDirection, lane: CorridorLane, fromX: number): Point2[] {
  const endX = corridorEndX(direction);
  const sign = direction === 'north' ? 1 : -1;
  const points: Point2[] = [{ x: fromX, z: corridorLaneZAt(direction, lane, fromX) }];
  if (lane === 'right') {
    const segments = 10;
    for (let k = 0; k <= segments; k++) {
      const step = direction === 'north' ? k : segments - k;
      const x = NARROW_SECTION.endX + (NARROW_SECTION.taperLengthM * step) / segments;
      if ((x - fromX) * sign > 0.01 && (endX - x) * sign > 0.01) points.push({ x, z: corridorLaneZAt(direction, lane, x) });
    }
  }
  points.push({ x: endX, z: corridorLaneZAt(direction, lane, endX) });
  return points;
}

/** Recorrido por un carril de la ruta, desde `startX` hasta el final. Lo usan los autos del tránsito. */
export function buildCorridorLaneRoute(direction: TravelDirection, lane: CorridorLane, startX: number): DriveRoute {
  const points = corridorLanePoints(direction, lane, startX);
  return buildPolylineRoute({ kind: 'corridor', direction }, points, mainControlsAhead(direction, startX, 0));
}

/**
 * Recorrido que se pasa al otro carril en una curva suave de `changeLengthM`
 * metros y sigue derecho hasta el final. Lo usa el apurado para adelantar.
 */
export function buildCorridorLaneChangeRoute(
  direction: TravelDirection,
  toLane: CorridorLane,
  startX: number,
  changeLengthM = 25,
): DriveRoute {
  const sign = direction === 'north' ? 1 : -1;
  const changeEndX = startX + sign * changeLengthM;
  const fromZ = corridorLaneZAt(direction, toLane === 'right' ? 'left' : 'right', startX);
  const toZ = corridorLaneZAt(direction, toLane, changeEndX);
  const points: Point2[] = [];
  const segments = 10;
  for (let k = 0; k <= segments; k++) {
    const f = k / segments;
    const blend = (1 - Math.cos(Math.PI * f)) / 2;
    points.push({ x: startX + sign * changeLengthM * f, z: fromZ + (toZ - fromZ) * blend });
  }
  points.push(...corridorLanePoints(direction, toLane, changeEndX).slice(1));
  return buildPolylineRoute({ kind: 'corridor', direction }, points, mainControlsAhead(direction, startX, 0));
}

/** Medidas del giro a la derecha desde la ruta a una transversal. */
export const RIGHT_TURN = {
  /** Radio de la curva, medido sobre el centro del carril. */
  radiusM: 6,
  /** Velocidad máxima en la curva (≈ 18 km/h). */
  maxSpeedMps: 5,
  /** Hay que poner el giro al menos estos metros antes de que empiece la curva. */
  minDistanceM: 20,
  /** Y como mucho estos: más lejos, la esquina todavía no es "la próxima". */
  maxDistanceM: 250,
  /** El viaje termina estos metros antes del final dibujado de la transversal. */
  endBeforeM: 10,
} as const;

/** Lado de la ruta al que se dobla a la derecha: yendo al norte, el sur (z > 0), y al revés. */
export function rightTurnSide(direction: TravelDirection): TransversalSide {
  return direction === 'north' ? 'south' : 'north';
}

/** x donde empieza la curva para doblar a la derecha en una transversal. */
export function rightTurnStartX(streetIndex: number, direction: TravelDirection): number {
  const sign = direction === 'north' ? 1 : -1;
  // En la transversal se va por la mano derecha: medio carril antes del eje.
  const exitLaneX = streetAxisX(streetIndex) - (sign * ROAD_LAYOUT.transversalHalfWidth) / 2;
  return exitLaneX - sign * RIGHT_TURN.radiusM;
}

/** La transversal más cercana adelante donde todavía se llega a doblar a la derecha desde `x`. */
export function nextRightTurnStreet(direction: TravelDirection, x: number): number | undefined {
  const sign = direction === 'north' ? 1 : -1;
  let best: number | undefined;
  let bestAhead = Infinity;
  TRANSVERSAL_STREETS.forEach((_, streetIndex) => {
    const ahead = (rightTurnStartX(streetIndex, direction) - x) * sign;
    if (ahead >= RIGHT_TURN.minDistanceM && ahead <= RIGHT_TURN.maxDistanceM && ahead < bestAhead) {
      best = streetIndex;
      bestAhead = ahead;
    }
  });
  return best;
}

/**
 * Recorrido que sigue por el carril derecho de la ruta desde `fromX`, dobla a
 * la derecha en la transversal `streetIndex` y la recorre hasta el final.
 */
export function buildRightTurnRoute(direction: TravelDirection, streetIndex: number, fromX: number): DriveRoute {
  const sign = direction === 'north' ? 1 : -1;
  const rightZ = direction === 'north' ? 1 : -1;
  const startX = rightTurnStartX(streetIndex, direction);

  const points = corridorLanePoints(direction, 'right', fromX).filter((p, i) => i === 0 || (startX - p.x) * sign > 0.01);
  const turnStart: Point2 = { x: startX, z: corridorLaneZAt(direction, 'right', startX) };
  points.push(turnStart);
  const turnEnd = appendQuarterTurn(points, turnStart, { x: sign, z: 0 }, { x: 0, z: rightZ }, RIGHT_TURN.radiusM);
  points.push({ x: turnEnd.x, z: rightZ * (ROAD_LAYOUT.transversalLength - RIGHT_TURN.endBeforeM) });

  const sTurnStart = lengthUpTo(points, turnStart);
  // Los semáforos de la ruta cuentan hasta el de la esquina donde se dobla (su línea queda antes de la curva).
  const controls = mainControlsAhead(direction, fromX, 0).filter((control) => control.s <= sTurnStart + 0.5);
  return buildPolylineRoute({ kind: 'corridor', direction }, points, controls, {
    speedLimits: [{ startS: sTurnStart, endS: lengthUpTo(points, turnEnd), maxSpeedMps: RIGHT_TURN.maxSpeedMps }],
    turnInto: { streetIndex, side: rightTurnSide(direction) },
  });
}

function controlKey(control: StopControl): string {
  return control.light.kind === 'main' ? `${control.streetIndex}:main:${control.light.direction}` : `${control.streetIndex}:transversal`;
}

/** Qué líneas de frenado de `route` ya quedaron atrás en `s`, para recordarlas al cambiar de recorrido. */
export function passedControlKeys(route: DriveRoute, s: number): string[] {
  return route.controls.filter((control) => control.s <= s).map(controlKey);
}

/**
 * `next` sin las líneas de frenado ya cruzadas en este viaje (`passed`, que se
 * junta con `passedControlKeys` en cada cambio de recorrido). Al cambiar de
 * recorrido en plena marcha las líneas se vuelven a ubicar desde x, y en el
 * ensanche el largo del recorrido no coincide con la distancia en x: sin esto,
 * una línea ya contada podría quedar otra vez adelante.
 */
export function withoutPassedControls(next: DriveRoute, passed: ReadonlySet<string>): DriveRoute {
  if (passed.size === 0) return next;
  return { ...next, controls: next.controls.filter((control) => !passed.has(controlKey(control))) };
}

/**
 * Pone el giro a la derecha: arma el recorrido que dobla en la próxima esquina
 * desde donde está el auto (`s` sobre `current`), o dice por qué no se puede.
 */
export function planRightTurn(current: DriveRoute, s: number): { route: DriveRoute; streetIndex: number } | { blocked: string } {
  const sample = current.sampleAt(s);
  const along = Math.cos(sample.heading);
  if (Math.abs(along) < 0.95) return { blocked: 'Todavía no estás en la ruta' };
  const direction: TravelDirection = along > 0 ? 'north' : 'south';
  // Va por el carril cuyo centro tiene más cerca (en el tramo de un carril coinciden: cuenta como el derecho).
  // En el ensanche los centros están a menos de un ancho de carril, así que no alcanza con una distancia fija.
  const toRight = Math.abs(sample.z - corridorLaneZAt(direction, 'right', sample.x));
  const toLeft = Math.abs(sample.z - corridorLaneZAt(direction, 'left', sample.x));
  if (toLeft < toRight || toRight > ROAD_LAYOUT.laneWidth / 4) {
    return { blocked: 'Para doblar a la derecha pasate al carril derecho' };
  }
  const streetIndex = nextRightTurnStreet(direction, sample.x);
  if (streetIndex === undefined) return { blocked: 'No hay una esquina cerca para doblar' };
  return { route: buildRightTurnRoute(direction, streetIndex, sample.x), streetIndex };
}

/** Entradas posibles: los dos extremos de la ruta y cada acceso de transversal con semáforo. */
export function availableDriveEntries(): { entry: DriveEntry; label: string }[] {
  const first = TRANSVERSAL_STREETS[0].name;
  const last = TRANSVERSAL_STREETS[TRANSVERSAL_STREETS.length - 1].name;
  const options: { entry: DriveEntry; label: string }[] = [
    { entry: { kind: 'corridor', direction: 'north' }, label: `Ruta 8 desde ${first}, hacia ${last}` },
    { entry: { kind: 'corridor', direction: 'south' }, label: `Ruta 8 desde ${last}, hacia ${first}` },
  ];

  TRANSVERSAL_STREETS.forEach((street, streetIndex) => {
    (['north', 'south'] as const).forEach((side) => {
      if (!street.lights[side]) return;
      (['north', 'south'] as const).forEach((direction) => {
        const isLastInDirection =
          (direction === 'north' && streetIndex === TRANSVERSAL_STREETS.length - 1) ||
          (direction === 'south' && streetIndex === 0);
        if (isLastInDirection) return;
        const sideLabel = side === 'north' ? 'lado norte' : 'lado sur';
        const towards = direction === 'north' ? last : first;
        options.push({
          entry: { kind: 'transversal', streetIndex, side, direction },
          label: `${street.name} (${sideLabel}), doblar hacia ${towards}`,
        });
      });
    });
  });
  return options;
}
