/**
 * Piezas del entorno HD hechas en Blender (`tools/blender/crear_entorno.py`) y guardadas en
 * `public/models/entorno-hd.glb`. Cada pieza es una malla de tamaño unitario, centrada en el origen,
 * que reemplaza la forma simple (caja, cilindro o esfera) de las instancias de `corridor-scene.ts`.
 */
import * as THREE from 'three';
import { createGltfLoader } from './draco-loader';

export const ENVIRONMENT_MODEL_FILE = 'models/entorno-hd.glb';

export const ENVIRONMENT_PIECE_NAMES = [
  'edificio',
  'marquesina',
  'cartel_tablero',
  'cartel_poste',
  'arbol_tronco',
  'arbol_copa',
  'columna_poste',
  'columna_brazo',
  'columna_luminaria',
  'poste_hormigon',
  'poste_cruceta',
  'semaforo_caja',
  'semaforo_fondo',
  'semaforo_poste',
  'semaforo_brazo',
] as const;
export type EnvironmentPieceName = (typeof ENVIRONMENT_PIECE_NAMES)[number];

/** Piezas con color de vértice (paredes en blanco para teñirlas por instancia); las demás son de un solo color. */
const PIECES_WITH_VERTEX_COLOR: readonly EnvironmentPieceName[] = ['edificio', 'marquesina', 'cartel_tablero'];

export type EnvironmentModels = Record<EnvironmentPieceName, THREE.BufferGeometry>;

/** Descarga el archivo y devuelve la geometría de cada pieza. */
export async function loadEnvironmentModels(url: string): Promise<EnvironmentModels> {
  const gltf = await createGltfLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);

  const geometries = new Map<string, THREE.BufferGeometry>();
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      geometries.set(object.name, object.geometry.clone().applyMatrix4(object.matrixWorld));
    }
  });

  const models = {} as EnvironmentModels;
  for (const name of ENVIRONMENT_PIECE_NAMES) {
    const geometry = geometries.get(`entorno_${name}`);
    if (!geometry) throw new Error(`Falta la pieza de entorno "${name}"`);
    if (!PIECES_WITH_VERTEX_COLOR.includes(name)) geometry.deleteAttribute('color');
    models[name] = geometry;
  }
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.dispose();
  });
  return models;
}
