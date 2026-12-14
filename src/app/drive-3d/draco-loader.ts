/**
 * Cargador de `.glb` con compresión Draco. Los archivos HD (`autos-hd.glb`, `entorno-hd.glb`, `cabina-hd.glb`)
 * van comprimidos; el decodificador se sirve en `draco/` (ver `assets` de `angular.json`) y solo se pide
 * si algún archivo usa Draco, así el modo estándar no baja nada de más.
 */
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

let sharedDracoLoader: DRACOLoader | null = null;

/** Un `GLTFLoader` que sabe leer Draco; todos comparten el mismo decodificador. */
export function createGltfLoader(): GLTFLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath('draco/');
  }
  return new GLTFLoader().setDRACOLoader(sharedDracoLoader);
}

/** Libera los hilos del decodificador; el próximo `createGltfLoader` arma otro. */
export function disposeDracoLoader(): void {
  sharedDracoLoader?.dispose();
  sharedDracoLoader = null;
}
