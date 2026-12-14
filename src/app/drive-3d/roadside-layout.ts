/**
 * Qué hay a cada lado de la ruta, cuadra por cuadra, copiado a ojo de las capturas satelitales.
 *
 * - Cada cuadra se identifica por la calle que tiene del lado de Chile (`after`); `null` es el tramo
 *   antes de Chile.
 * - `north` es el lado derecho yendo de Chile a Leoncio de la Barrera (arriba en la captura, `z > 0`)
 *   y `south` el izquierdo.
 * - `from` y `to` son fracciones (0 a 1) del largo de la cuadra, contadas desde el extremo de Chile.
 *   En las capturas ese extremo es el de la derecha.
 * - Un lado sin entrada, o un tramo sin cubrir, usa los lotes al azar de siempre (`mixed`).
 */
export type RoadsideKind =
  /** Casas y locales bajos, pegados entre sí. */
  | 'building'
  /** Galpón o nave grande y baja. */
  | 'warehouse'
  /** Terreno vacío, playa de estacionamiento o estación de servicio: no se dibuja nada. */
  | 'open'
  /** Plaza o arboleda. */
  | 'trees'
  /** Lotes al azar. */
  | 'mixed';

export interface RoadsideSegment {
  from: number;
  to: number;
  kind: RoadsideKind;
  /** Metros extra entre la ruta y el edificio (playa de estacionamiento o jardín al frente). */
  frontYardM?: number;
}

export interface RoadsideBlock {
  after: string | null;
  north: RoadsideSegment[];
  south: RoadsideSegment[];
}

export const ROADSIDE_BLOCKS: readonly RoadsideBlock[] = [
  // Antes de Chile: la plaza al norte y campo abierto con algunos árboles al sur.
  {
    after: null,
    north: [{ from: 0, to: 0.55, kind: 'mixed' }, { from: 0.55, to: 1, kind: 'trees' }],
    south: [{ from: 0, to: 0.6, kind: 'mixed' }, { from: 0.6, to: 0.8, kind: 'open' }, { from: 0.8, to: 1, kind: 'trees' }],
  },
  {
    after: 'Chile',
    north: [{ from: 0, to: 0.08, kind: 'open' }, { from: 0.08, to: 0.3, kind: 'building' }, { from: 0.3, to: 0.5, kind: 'open' }, { from: 0.5, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 1, kind: 'warehouse', frontYardM: 10 }],
  },
  {
    after: 'Uruguay',
    north: [{ from: 0, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.95, kind: 'warehouse', frontYardM: 12 }, { from: 0.95, to: 1, kind: 'open' }],
  },
  {
    after: '2 de abril',
    north: [{ from: 0, to: 0.19, kind: 'open' }, { from: 0.19, to: 0.36, kind: 'trees' }, { from: 0.36, to: 0.6, kind: 'building' }, { from: 0.6, to: 0.8, kind: 'trees' }, { from: 0.8, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.2, kind: 'open' }, { from: 0.2, to: 0.58, kind: 'warehouse', frontYardM: 6 }, { from: 0.58, to: 1, kind: 'open' }],
  },
  {
    after: 'Sarmiento',
    north: [{ from: 0, to: 1, kind: 'warehouse' }],
    south: [{ from: 0, to: 0.07, kind: 'open' }, { from: 0.07, to: 0.88, kind: 'warehouse', frontYardM: 14 }, { from: 0.88, to: 1, kind: 'open' }],
  },
  {
    after: 'Dante Aligheri',
    north: [{ from: 0, to: 0.03, kind: 'open' }, { from: 0.03, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.3, kind: 'trees' }, { from: 0.3, to: 0.71, kind: 'open' }, { from: 0.71, to: 0.95, kind: 'building' }, { from: 0.95, to: 1, kind: 'open' }],
  },
  {
    after: 'J.B. Alberdi',
    north: [{ from: 0, to: 0.16, kind: 'building' }, { from: 0.16, to: 0.47, kind: 'open' }, { from: 0.47, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 0.03, kind: 'open' }, { from: 0.03, to: 0.9, kind: 'warehouse', frontYardM: 10 }, { from: 0.9, to: 1, kind: 'open' }],
  },
  {
    after: 'Rivadavia',
    north: [{ from: 0, to: 0.06, kind: 'open' }, { from: 0.06, to: 0.58, kind: 'warehouse' }, { from: 0.58, to: 0.95, kind: 'building' }, { from: 0.95, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.35, kind: 'warehouse', frontYardM: 12 }, { from: 0.35, to: 0.62, kind: 'open' }, { from: 0.62, to: 0.95, kind: 'building' }, { from: 0.95, to: 1, kind: 'open' }],
  },
  {
    after: 'Roca',
    north: [{ from: 0, to: 0.03, kind: 'open' }, { from: 0.03, to: 0.9, kind: 'warehouse' }, { from: 0.9, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.34, kind: 'warehouse' }, { from: 0.34, to: 0.9, kind: 'open' }, { from: 0.9, to: 1, kind: 'trees' }],
  },
  {
    after: 'Iturraspe',
    north: [{ from: 0, to: 0.22, kind: 'open' }, { from: 0.22, to: 0.85, kind: 'building' }, { from: 0.85, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.06, kind: 'open' }, { from: 0.06, to: 0.4, kind: 'warehouse', frontYardM: 4 }, { from: 0.4, to: 0.85, kind: 'warehouse' }, { from: 0.85, to: 1, kind: 'open' }],
  },
  {
    after: 'Pellegrini',
    north: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 0.23, kind: 'building' }, { from: 0.23, to: 0.26, kind: 'open' }, { from: 0.26, to: 0.45, kind: 'building' }, { from: 0.45, to: 0.66, kind: 'open' }, { from: 0.66, to: 0.83, kind: 'building' }, { from: 0.83, to: 1, kind: 'trees' }],
    south: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 0.34, kind: 'warehouse', frontYardM: 4 }, { from: 0.34, to: 0.78, kind: 'trees' }, { from: 0.78, to: 1, kind: 'building' }],
  },
  {
    after: 'Mitre',
    north: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.26, kind: 'open' }, { from: 0.26, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 0.32, kind: 'open' }, { from: 0.32, to: 0.7, kind: 'building', frontYardM: 10 }, { from: 0.7, to: 1, kind: 'building' }],
  },
  {
    after: 'Alvear',
    north: [{ from: 0, to: 0.24, kind: 'building' }, { from: 0.24, to: 0.67, kind: 'warehouse' }, { from: 0.67, to: 0.96, kind: 'building' }, { from: 0.96, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.35, kind: 'warehouse', frontYardM: 12 }, { from: 0.35, to: 0.9, kind: 'building', frontYardM: 12 }, { from: 0.9, to: 1, kind: 'open' }],
  },
  {
    after: 'Chacabuco',
    north: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 0.9, kind: 'warehouse', frontYardM: 14 }, { from: 0.9, to: 1, kind: 'open' }],
  },
  {
    after: 'Maipu',
    north: [{ from: 0, to: 0.03, kind: 'open' }, { from: 0.03, to: 0.35, kind: 'building' }, { from: 0.35, to: 0.38, kind: 'open' }, { from: 0.38, to: 0.98, kind: 'warehouse' }, { from: 0.98, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 0.78, kind: 'warehouse', frontYardM: 12 }, { from: 0.78, to: 1, kind: 'open' }],
  },
  {
    after: '25 de mayo',
    north: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.38, kind: 'warehouse' }, { from: 0.38, to: 0.4, kind: 'open' }, { from: 0.4, to: 0.6, kind: 'building' }, { from: 0.6, to: 0.86, kind: 'open' }, { from: 0.86, to: 1, kind: 'building' }],
    south: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.38, kind: 'building', frontYardM: 10 }, { from: 0.38, to: 0.66, kind: 'open' }, { from: 0.66, to: 0.9, kind: 'warehouse', frontYardM: 10 }, { from: 0.9, to: 1, kind: 'open' }],
  },
  {
    after: 'Irigoyen',
    north: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.93, kind: 'warehouse' }, { from: 0.93, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.35, kind: 'warehouse', frontYardM: 8 }, { from: 0.35, to: 0.7, kind: 'open' }, { from: 0.7, to: 0.92, kind: 'building', frontYardM: 8 }, { from: 0.92, to: 1, kind: 'open' }],
  },
  {
    after: '9 de julio',
    north: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 0.55, kind: 'warehouse' }, { from: 0.55, to: 0.78, kind: 'building' }, { from: 0.78, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.04, kind: 'open' }, { from: 0.04, to: 0.62, kind: 'warehouse', frontYardM: 28 }, { from: 0.62, to: 0.9, kind: 'building', frontYardM: 14 }, { from: 0.9, to: 1, kind: 'open' }],
  },
  {
    after: 'Pueyrredon',
    north: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.5, kind: 'building' }, { from: 0.5, to: 0.85, kind: 'warehouse' }, { from: 0.85, to: 0.98, kind: 'building' }, { from: 0.98, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.06, kind: 'open' }, { from: 0.06, to: 0.48, kind: 'warehouse', frontYardM: 25 }, { from: 0.48, to: 0.8, kind: 'open' }, { from: 0.8, to: 0.95, kind: 'trees' }, { from: 0.95, to: 1, kind: 'open' }],
  },
  {
    after: 'Lopez',
    north: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.46, kind: 'building' }, { from: 0.46, to: 0.48, kind: 'open' }, { from: 0.48, to: 0.95, kind: 'warehouse' }, { from: 0.95, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.05, kind: 'open' }, { from: 0.05, to: 0.4, kind: 'building', frontYardM: 10 }, { from: 0.4, to: 0.68, kind: 'warehouse', frontYardM: 4 }, { from: 0.68, to: 1, kind: 'open' }],
  },
  {
    after: 'Colon',
    north: [{ from: 0, to: 0.03, kind: 'open' }, { from: 0.03, to: 0.98, kind: 'building' }, { from: 0.98, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.36, kind: 'open' }, { from: 0.36, to: 0.38, kind: 'open' }, { from: 0.38, to: 0.85, kind: 'warehouse', frontYardM: 6 }, { from: 0.85, to: 0.87, kind: 'open' }, { from: 0.87, to: 1, kind: 'building' }],
  },
  {
    after: 'Brown',
    north: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.46, kind: 'building' }, { from: 0.46, to: 0.48, kind: 'open' }, { from: 0.48, to: 0.7, kind: 'building' }, { from: 0.7, to: 0.72, kind: 'open' }, { from: 0.72, to: 0.94, kind: 'trees' }, { from: 0.94, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.29, kind: 'warehouse', frontYardM: 10 }, { from: 0.29, to: 0.31, kind: 'open' }, { from: 0.31, to: 0.7, kind: 'building', frontYardM: 8 }, { from: 0.7, to: 0.74, kind: 'open' }, { from: 0.74, to: 0.94, kind: 'trees' }, { from: 0.94, to: 1, kind: 'open' }],
  },
  {
    after: 'Avellaneda',
    north: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.32, kind: 'building' }, { from: 0.32, to: 0.5, kind: 'open' }, { from: 0.5, to: 0.96, kind: 'building' }, { from: 0.96, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.38, kind: 'warehouse', frontYardM: 28 }, { from: 0.38, to: 0.72, kind: 'open' }, { from: 0.72, to: 0.97, kind: 'building', frontYardM: 20 }, { from: 0.97, to: 1, kind: 'open' }],
  },
  {
    after: 'Saenz peña',
    north: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.12, kind: 'building' }, { from: 0.12, to: 0.46, kind: 'warehouse' }, { from: 0.46, to: 0.87, kind: 'building' }, { from: 0.87, to: 1, kind: 'trees' }],
    south: [{ from: 0, to: 0.02, kind: 'open' }, { from: 0.02, to: 0.24, kind: 'building', frontYardM: 20 }, { from: 0.24, to: 0.62, kind: 'warehouse', frontYardM: 8 }, { from: 0.62, to: 0.93, kind: 'open' }, { from: 0.93, to: 1, kind: 'building' }],
  },
  {
    after: 'Quintana',
    north: [{ from: 0, to: 0.3, kind: 'open' }, { from: 0.3, to: 0.55, kind: 'building' }, { from: 0.55, to: 0.85, kind: 'warehouse' }, { from: 0.85, to: 1, kind: 'open' }],
    south: [{ from: 0, to: 0.3, kind: 'open' }, { from: 0.3, to: 0.55, kind: 'building', frontYardM: 12 }, { from: 0.55, to: 0.92, kind: 'trees' }, { from: 0.92, to: 1, kind: 'open' }],
  },
  // Después de Leoncio de la Barrera: solo se ve el primer tramo; el resto al azar.
  {
    after: 'Leoncio de la Barrera',
    north: [{ from: 0, to: 0.17, kind: 'building' }, { from: 0.17, to: 0.42, kind: 'warehouse' }, { from: 0.42, to: 0.72, kind: 'building' }, { from: 0.72, to: 1, kind: 'mixed' }],
    south: [{ from: 0, to: 0.44, kind: 'open' }, { from: 0.44, to: 0.56, kind: 'warehouse', frontYardM: 20 }, { from: 0.56, to: 0.72, kind: 'open' }, { from: 0.72, to: 1, kind: 'mixed' }],
  },
];

/** Los tramos de un lado de la cuadra que sigue a la calle `after` (`null`: antes de Chile); `undefined` si no hay datos. */
export function roadsideSegments(after: string | null, side: 'north' | 'south'): readonly RoadsideSegment[] | undefined {
  return ROADSIDE_BLOCKS.find((block) => block.after === after)?.[side];
}
