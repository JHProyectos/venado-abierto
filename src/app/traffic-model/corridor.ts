/**
 * Datos fijos del corredor de Ruta 8: calles transversales, distancias y qué
 * accesos tienen semáforo. Lo usan la vista 2D y la vista 3D.
 */

export interface TransversalStreet {
  name: string;
  /** Distancia en metros medida desde cada extremo del corredor. */
  distance: {
    /** Desde Chile (inicio del sentido norte, hacia Leoncio de la Barrera). */
    north: number;
    /** Desde Leoncio de la Barrera (inicio del sentido sur, hacia Chile). */
    south: number;
  };
  /** Qué lado de la transversal tiene semáforo (lado norte / lado sur de la ruta). */
  lights: {
    north?: boolean;
    south?: boolean;
  };
}

export const TRANSVERSAL_STREETS: readonly TransversalStreet[] = [
  // En Chile y en Leoncio de la Barrera solo se entra a la ruta desde el lado sur.
  { name: 'Chile', distance: { north: 0, south: 3150 }, lights: { north: false, south: true } },
  { name: 'Uruguay', distance: { north: 123, south: 3040 }, lights: { north: true, south: false } },
  { name: '2 de abril', distance: { north: 191, south: 2970 }, lights: { north: false, south: true } },
  { name: 'Sarmiento', distance: { north: 377, south: 2770 }, lights: { north: false, south: true } },
  { name: 'Dante Aligheri', distance: { north: 499, south: 2660 }, lights: { north: true, south: false } },
  { name: 'J.B. Alberdi', distance: { north: 615, south: 2540 }, lights: { north: false, south: true } },
  { name: 'Rivadavia', distance: { north: 734, south: 2420 }, lights: { north: true, south: false } },
  { name: 'Roca', distance: { north: 839, south: 2320 }, lights: { north: false, south: true } },
  { name: 'Iturraspe', distance: { north: 942, south: 2220 }, lights: { north: true, south: false } },
  { name: 'Pellegrini', distance: { north: 1050, south: 2120 }, lights: { north: false, south: true } },
  { name: 'Mitre', distance: { north: 1150, south: 2010 }, lights: { north: true, south: true } },
  { name: 'Alvear', distance: { north: 1260, south: 1890 }, lights: { north: false, south: true } },
  { name: 'Chacabuco', distance: { north: 1380, south: 1780 }, lights: { north: true, south: false } },
  { name: 'Maipu', distance: { north: 1490, south: 1670 }, lights: { north: false, south: true } },
  { name: '25 de mayo', distance: { north: 1610, south: 1550 }, lights: { north: true, south: false } },
  { name: 'Irigoyen', distance: { north: 1730, south: 1430 }, lights: { north: true, south: true } },
  { name: '9 de julio', distance: { north: 1840, south: 1310 }, lights: { north: false, south: true } },
  { name: 'Pueyrredon', distance: { north: 1960, south: 1200 }, lights: { north: true, south: false } },
  { name: 'Lopez', distance: { north: 2070, south: 1080 }, lights: { north: false, south: true } },
  { name: 'Colon', distance: { north: 2190, south: 970 }, lights: { north: true, south: false } },
  { name: 'Brown', distance: { north: 2310, south: 849 }, lights: { north: false, south: true } },
  { name: 'Avellaneda', distance: { north: 2510, south: 684 }, lights: { north: false, south: true } },
  { name: 'Saenz peña', distance: { north: 2710, south: 442 }, lights: { north: true, south: true } },
  { name: 'Quintana', distance: { north: 2950, south: 205 }, lights: { north: false, south: true } },
  { name: 'Leoncio de la Barrera', distance: { north: 3150, south: 0 }, lights: { north: false, south: true } },
];

export const CORRIDOR_LENGTH_M = 3150;

/** Índice de Quintana: tiene flecha de giro a la izquierda en el sentido sur. */
export const QUINTANA_INDEX = 23;
