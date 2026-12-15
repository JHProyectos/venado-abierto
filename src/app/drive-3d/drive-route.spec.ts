import { TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import {
  DriveRoute,
  NARROW_SECTION,
  RIGHT_TURN,
  ROAD_LAYOUT,
  buildCorridorLaneRoute,
  buildDriveRoute,
  buildRightTurnRoute,
  corridorLaneZAt,
  mainStopLineX,
  nextRightTurnStreet,
  passedControlKeys,
  planRightTurn,
  rightTurnStartX,
  streetAxisX,
  withoutPassedControls,
} from './drive-route';
import { curveTargetSpeed } from './vehicle-driving';

const IRIGOYEN = TRANSVERSAL_STREETS.findIndex((street) => street.name === 'Irigoyen');

/** El recorrido no salta: entre dos muestras a 0,5 m nunca hay más de 0,5 m. */
function expectContinuous(route: DriveRoute): void {
  let previous = route.sampleAt(0);
  for (let s = 0.5; s <= route.length; s += 0.5) {
    const sample = route.sampleAt(s);
    expect(Math.hypot(sample.x - previous.x, sample.z - previous.z)).toBeLessThanOrEqual(0.5 + 1e-6);
    previous = sample;
  }
}

describe('giro a la derecha desde la ruta', () => {
  it('yendo al norte, dobla en Irigoyen hacia el lado sur y la recorre por su mano', () => {
    const fromX = streetAxisX(IRIGOYEN) - 150;
    const route = buildRightTurnRoute('north', IRIGOYEN, fromX);
    const end = route.sampleAt(route.length);

    expect(route.turnInto).toEqual({ streetIndex: IRIGOYEN, side: 'south' });
    expect(end.heading).toBeCloseTo(Math.PI / 2, 5);
    expect(end.x).toBeCloseTo(streetAxisX(IRIGOYEN) - ROAD_LAYOUT.transversalHalfWidth / 2, 5);
    expect(end.z).toBeCloseTo(ROAD_LAYOUT.transversalLength - RIGHT_TURN.endBeforeM, 5);
    expect(route.sampleAt(0).z).toBeCloseTo(corridorLaneZAt('north', 'right', fromX), 5);
    expectContinuous(route);
  });

  it('yendo al sur, dobla hacia el lado norte', () => {
    const route = buildRightTurnRoute('south', IRIGOYEN, streetAxisX(IRIGOYEN) + 150);
    const end = route.sampleAt(route.length);

    expect(route.turnInto).toEqual({ streetIndex: IRIGOYEN, side: 'north' });
    expect(end.heading).toBeCloseTo(-Math.PI / 2, 5);
    expect(end.x).toBeCloseTo(streetAxisX(IRIGOYEN) + ROAD_LAYOUT.transversalHalfWidth / 2, 5);
    expect(end.z).toBeCloseTo(-(ROAD_LAYOUT.transversalLength - RIGHT_TURN.endBeforeM), 5);
    expectContinuous(route);
  });

  it('respeta los semáforos hasta la esquina donde dobla, y ninguno después', () => {
    const route = buildRightTurnRoute('north', IRIGOYEN, streetAxisX(IRIGOYEN - 2) - 30);
    expect(route.controls.map((control) => control.streetIndex)).toEqual([IRIGOYEN - 2, IRIGOYEN - 1, IRIGOYEN]);
    // La línea de frenado de la esquina queda antes de la curva.
    expect(route.controls[route.controls.length - 1].s).toBeLessThan(route.speedLimits[0].startS);
  });

  it('la curva es un tramo lento y se frena antes de llegar', () => {
    const route = buildRightTurnRoute('north', IRIGOYEN, streetAxisX(IRIGOYEN) - 150);
    const curve = route.speedLimits[0];
    expect(curveTargetSpeed(route, (curve.startS + curve.endS) / 2)).toBeCloseTo(RIGHT_TURN.maxSpeedMps, 5);
    expect(curveTargetSpeed(route, curve.startS - 60)).toBeGreaterThan(RIGHT_TURN.maxSpeedMps);
    expect(curveTargetSpeed(route, curve.endS + 1)).toBe(Infinity);
    expect(curveTargetSpeed(buildDriveRoute({ kind: 'corridor', direction: 'north' }), 100)).toBe(Infinity);
  });

  it('la próxima esquina es la primera a la que todavía se llega', () => {
    const justBefore = rightTurnStartX(IRIGOYEN, 'north') - RIGHT_TURN.minDistanceM / 2;
    expect(nextRightTurnStreet('north', justBefore)).toBe(IRIGOYEN + 1);
    expect(nextRightTurnStreet('north', rightTurnStartX(IRIGOYEN, 'north') - 50)).toBe(IRIGOYEN);
    expect(nextRightTurnStreet('south', rightTurnStartX(IRIGOYEN, 'south') + 50)).toBe(IRIGOYEN);
  });

  it('desde el carril izquierdo no deja doblar a la derecha', () => {
    const fromX = streetAxisX(IRIGOYEN) - 100;
    const left = planRightTurn(buildCorridorLaneRoute('north', 'left', fromX), 0);
    expect(left).toEqual({ blocked: 'Para doblar a la derecha pasate al carril derecho' });

    const right = planRightTurn(buildCorridorLaneRoute('north', 'right', fromX), 0);
    expect('streetIndex' in right && right.streetIndex).toBe(IRIGOYEN);
  });

  it('en el ensanche distingue el carril izquierdo aunque los dos estén cerca', () => {
    const x = NARROW_SECTION.endX + NARROW_SECTION.taperLengthM / 3;
    expect(planRightTurn(buildCorridorLaneRoute('south', 'left', x), 0)).toEqual({
      blocked: 'Para doblar a la derecha pasate al carril derecho',
    });
    expect('route' in planRightTurn(buildCorridorLaneRoute('south', 'right', x), 0)).toBeTrue();
  });

  it('en el tramo de un solo carril deja doblar', () => {
    const x = NARROW_SECTION.endX - 100;
    expect('route' in planRightTurn(buildCorridorLaneRoute('north', 'left', x), 0)).toBeTrue();
  });

  it('al cambiar de recorrido no vuelve a poner adelante un semáforo ya cruzado', () => {
    const SARMIENTO = TRANSVERSAL_STREETS.findIndex((street) => street.name === 'Sarmiento');
    // Arranca antes del ensanche: ahí el largo del recorrido es mayor que la distancia en x.
    const previous = buildCorridorLaneRoute('north', 'right', NARROW_SECTION.endX - 20);
    const crossed = previous.controls.find((control) => control.streetIndex === SARMIENTO)!;
    const x = previous.sampleAt(crossed.s).x;
    expect(x).toBeLessThan(mainStopLineX(SARMIENTO, 'north'));

    const passed = new Set(passedControlKeys(previous, crossed.s));
    const rebuilt = buildCorridorLaneRoute('north', 'right', x);
    expect(rebuilt.controls.some((control) => control.streetIndex === SARMIENTO)).toBeTrue();
    const filtered = withoutPassedControls(rebuilt, passed);
    expect(filtered.controls.some((control) => control.streetIndex === SARMIENTO)).toBeFalse();
    expect(filtered.controls.length).toBe(rebuilt.controls.length - 1);
  });

  it('poner y sacar el giro no devuelve un semáforo ya cruzado', () => {
    const SARMIENTO = TRANSVERSAL_STREETS.findIndex((street) => street.name === 'Sarmiento');
    const previous = buildCorridorLaneRoute('north', 'right', NARROW_SECTION.endX - 20);
    const crossed = previous.controls.find((control) => control.streetIndex === SARMIENTO)!;
    const sCrossed = crossed.s + 0.01;
    const x = previous.sampleAt(sCrossed).x;

    // Lo mismo que hace el componente: junta lo cruzado en cada recorrido que deja.
    const passed = new Set(passedControlKeys(previous, sCrossed));
    const plan = planRightTurn(previous, sCrossed);
    if (!('route' in plan)) throw new Error(plan.blocked);
    const turn = withoutPassedControls(plan.route, passed);
    passedControlKeys(turn, 0).forEach((key) => passed.add(key));
    const straight = withoutPassedControls(buildCorridorLaneRoute('north', 'right', x), passed);

    expect(straight.controls.some((control) => control.streetIndex === SARMIENTO)).toBeFalse();
  });

  it('entrando por una transversal, no deja doblar hasta estar en la ruta', () => {
    const route = buildDriveRoute({ kind: 'transversal', streetIndex: IRIGOYEN, side: 'south', direction: 'north' });
    expect(planRightTurn(route, 0)).toEqual({ blocked: 'Todavía no estás en la ruta' });
  });
});
