/**
 * Modelos de auto hechos en Blender (`tools/blender/crear_autos.py`) y guardados
 * en `public/models/autos.glb`. Cada tipo tiene dos mallas:
 *  - pintura: carrocería y techo, en blanco, para teñirlos por instancia;
 *  - detalle: vidrios, paragolpes, ruedas y luces, con color de vértice.
 */
import * as THREE from 'three';
import { createGltfLoader } from './draco-loader';

export const CAR_MODEL_NAMES = ['sedan', 'hatch', 'pickup', 'furgon'] as const;
export type CarModelName = (typeof CAR_MODEL_NAMES)[number];

/** Gráficos: estándar o HD. Cada uno tiene su archivo de modelos, con las mismas mallas. */
export type GraphicsMode = 'standard' | 'hd';
export const CAR_MODEL_FILES: Record<GraphicsMode, string> = {
  standard: 'models/autos.glb',
  hd: 'models/autos-hd.glb',
};

/** Cabina para la cámara de conductor, solo HD (`tools/blender/crear_autos.py`, `construir_cabina_hd`). */
export const CABIN_MODEL_FILE = 'models/cabina-hd.glb';

export interface CabinModel {
  /** Capó visto desde adentro; se pinta como el auto. */
  hood: THREE.BufferGeometry;
  /** Tablero, volante, parantes, techo, puertas y espejos, con color de vértice. */
  interior: THREE.BufferGeometry;
}

export interface CarModel {
  paint: THREE.BufferGeometry;
  detail: THREE.BufferGeometry;
}

export type CarModels = Record<CarModelName, CarModel>;

/** Qué tan seguido sale cada tipo en el tránsito: los autos chicos son los más comunes. */
const MODEL_MIX: readonly CarModelName[] = ['sedan', 'hatch', 'sedan', 'hatch', 'pickup', 'sedan', 'furgon', 'hatch'];

/** Tipo de auto de un auto del tránsito, siempre el mismo para el mismo `id`. */
export function carModelFor(carId: number): CarModelName {
  return MODEL_MIX[(carId * 5 + 3) % MODEL_MIX.length];
}

/** Descarga la cabina HD y devuelve sus dos mallas. */
export async function loadCabinModel(url: string): Promise<CabinModel> {
  const gltf = await createGltfLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const geometries = new Map<string, THREE.BufferGeometry>();
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) geometries.set(object.name, object.geometry.clone().applyMatrix4(object.matrixWorld));
  });
  const hood = geometries.get('cabina_capo');
  const interior = geometries.get('cabina_interior');
  if (!hood || !interior) throw new Error('Falta una malla de la cabina HD');
  hood.deleteAttribute('color');
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.dispose();
  });
  return { hood, interior };
}

/** Descarga el archivo y devuelve las mallas de cada tipo. */
export async function loadCarModels(url: string): Promise<CarModels> {
  const gltf = await createGltfLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);

  const geometries = new Map<string, THREE.BufferGeometry>();
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      geometries.set(object.name, object.geometry.clone().applyMatrix4(object.matrixWorld));
    }
  });

  const models = {} as CarModels;
  for (const name of CAR_MODEL_NAMES) {
    const paint = geometries.get(`${name}_pintura`);
    const detail = geometries.get(`${name}_detalle`);
    if (!paint || !detail) throw new Error(`Falta el modelo de auto "${name}"`);
    paint.deleteAttribute('color');
    models[name] = { paint, detail };
  }
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.dispose();
  });
  return models;
}
