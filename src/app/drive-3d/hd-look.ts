/**
 * Look del modo HD: más contraste que el estándar. Son constantes y funciones puras;
 * la escena (`corridor-scene.ts`) las aplica en `applyGraphicsLook`.
 */
import { SkyLook } from './sky-lighting';

export const HD_LOOK = {
  /** Exposición del tonemapping (ACES) del renderer en HD. */
  toneMappingExposure: 1.05,
  /** Menos luz de cielo y más de sol: sombras y volúmenes más marcados. */
  hemiScale: 0.8,
  sunScale: 1.25,
  /** Cielo: cuánto se cubre de nubes (0 a 1) y hasta qué altura (seno del ángulo) llega la bruma del horizonte. */
  cloudCover: 0.45,
  hazeHeight: 0.2,
  /** Niebla: empieza antes (fracción del comienzo de siempre) y se tiñe con este tanto del color del cenit. */
  fogNearScale: 0.7,
  fogZenithMix: 0.15,
  /** Tamaño en metros de un mosaico de la textura de asfalto. */
  asphaltTileM: 4,
  /** Cuánto refleja la pintura de los autos el mapa de entorno del cielo (`envMapIntensity`). */
  paintReflection: 0.45,
  /** Tamaño en metros de un mosaico de la textura de pasto. */
  grassTileM: 5,
  /** Tamaño en metros del mosaico del desgaste de las líneas, y el blanco algo amarillento de la pintura en HD. */
  markingTileM: 3,
  markingColor: 0xe9e6da,
} as const;

/** Copia del look del cielo con las luces ajustadas para HD. */
export function hdLightLook(look: SkyLook): SkyLook {
  return {
    ...look,
    hemiIntensity: look.hemiIntensity * HD_LOOK.hemiScale,
    sunIntensity: look.sunIntensity * HD_LOOK.sunScale,
  };
}
