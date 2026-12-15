import { TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import { buildDriveRoute, buildRightTurnRoute, streetAxisX } from './drive-route';
import { TrafficSimulation, occupantEntries } from './traffic-simulation';
import { initialVehicleState } from './vehicle-driving';

const IRIGOYEN = TRANSVERSAL_STREETS.findIndex((street) => street.name === 'Irigoyen');

describe('tránsito y el auto que dobla', () => {
  const route = buildRightTurnRoute('north', IRIGOYEN, streetAxisX(IRIGOYEN) - 150);
  const curve = route.speedLimits[0];
  const at = (s: number) => occupantEntries(route, { ...initialVehicleState(), s });

  it('mientras la cola pisa el carril derecho, lo sigue ocupando', () => {
    // A mitad de la curva el centro ya está girado unos 45°, pero la cola todavía está en el carril.
    const middle = at((curve.startS + curve.endS) / 2);
    expect(middle.map((entry) => `${entry.direction}:${entry.lane}`)).toContain('north:right');
    // El avance es el del centro: la cola más media carrocería.
    expect(middle[0].progress).toBeGreaterThan(route.sampleAt(curve.startS).x);
  });

  it('cuando ya entró a la transversal, deja el carril libre', () => {
    expect(at(curve.endS + 5)).toEqual([]);
  });

  it('no deja cambiar de carril a mitad de la curva de entrada desde una transversal', () => {
    const entry = buildDriveRoute({ kind: 'transversal', streetIndex: IRIGOYEN, side: 'south', direction: 'north' });
    // Un punto de la curva todavía girado (unos 40°) pero cerca de los carriles.
    let s = 0;
    while (Math.cos(entry.sampleAt(s).heading) < 0.75) s += 0.1;
    const traffic = new TrafficSimulation('empty');
    const change = traffic.protagonistLaneChange({ route: entry, state: { ...initialVehicleState(), s, speedMps: 8 } }, 'right');
    expect(change).toEqual({ blocked: 'Todavía no estás en la ruta' });
  });
});
