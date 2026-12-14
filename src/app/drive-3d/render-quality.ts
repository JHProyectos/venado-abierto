/**
 * Calidad de dibujo adaptativa: baja la resolución y la distancia de dibujo si
 * el celular no llega a una cantidad de cuadros fluida, y vuelve a subir si
 * sobra margen. No sabe nada de three.js: solo decide el nivel.
 */

export interface QualityLevel {
  /** Tope de la relación de píxeles (el real es el menor entre este y el de la pantalla). */
  pixelRatioCap: number;
  /** Hasta dónde se dibuja: es donde la niebla tapa todo. */
  drawDistanceM: number;
}

/** Del más lindo (0) al más liviano. */
export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { pixelRatioCap: 1.5, drawDistanceM: 850 },
  { pixelRatioCap: 1.0, drawDistanceM: 850 },
  { pixelRatioCap: 0.85, drawDistanceM: 620 },
  { pixelRatioCap: 0.65, drawDistanceM: 460 },
];

import type { GraphicsMode } from './car-models';

const STORAGE_KEY = 'ruta8.calidad';
const STORAGE_KEY_HD = 'ruta8.calidad.hd';
/** Cuadros que se miden juntos antes de decidir. */
const WINDOW_FRAMES = 90;
/** Cuadros que se descartan después de cada cambio (recompilación de shaders, redimensionado). */
const WARMUP_FRAMES = 30;
/** Por debajo de esto se baja un nivel. */
const LOW_FPS = 42;
/** Por encima de esto, durante varias ventanas seguidas, se prueba subir un nivel. */
const HIGH_FPS = 57;
const GOOD_WINDOWS_TO_UPGRADE = 4;
/** En el nivel más liviano, por debajo de esto no hay más que bajar: se avisa. */
export const TOO_SLOW_FPS = 30;
/** Ventanas seguidas por debajo de `TOO_SLOW_FPS` para avisar. */
export const TOO_SLOW_WINDOWS = 2;
/** Un cuadro más lento que esto (pestaña oculta, tirón puntual) no cuenta. */
const MAX_COUNTED_FRAME_S = 0.25;

/** Clave de `localStorage` donde cada modo de gráficos guarda su nivel. */
export function qualityStorageKey(mode: GraphicsMode): string {
  return mode === 'hd' ? STORAGE_KEY_HD : STORAGE_KEY;
}

/** Nivel guardado en `key`, o `undefined` si no hay o no es válido. */
function savedQualityLevel(key: string): number | undefined {
  try {
    const raw = window.localStorage.getItem(key);
    const saved = Number(raw);
    if (raw !== null && Number.isInteger(saved) && saved >= 0 && saved < QUALITY_LEVELS.length) return saved;
  } catch {
    // Sin almacenamiento (modo privado): se sigue sin recordar.
  }
  return undefined;
}

/**
 * Nivel con el que arrancar un modo: el último que anduvo en este dispositivo, o según lo que se ve del equipo.
 * El HD sin nivel propio guardado no arranca más arriba que el estándar.
 */
export function initialQualityLevel(mode: GraphicsMode = 'standard'): number {
  const saved = savedQualityLevel(qualityStorageKey(mode));
  if (saved !== undefined) return saved;
  const byDevice = isProbablyLowEnd() ? 1 : 0;
  return mode === 'hd' ? Math.max(initialQualityLevel('standard'), byDevice) : byDevice;
}

export function isProbablyLowEnd(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const cores = nav.hardwareConcurrency ?? 8;
  const memoryGb = nav.deviceMemory ?? 8;
  return touch && (cores <= 4 || memoryGb <= 3);
}

export class QualityGovernor {
  private frames = 0;
  private elapsedS = 0;
  private warmup = WARMUP_FRAMES;
  private goodWindows = 0;
  /** Mejor nivel permitido: sube si probar uno mejor terminó en una vuelta atrás. */
  private ceiling = 0;
  private justUpgraded = false;
  private slowWindows = 0;
  /** Cuadros por segundo de la última ventana medida; 0 hasta la primera. */
  lastFps = 0;
  private tooSlowNotified = false;

  constructor(
    public level: number,
    /** Clave de `localStorage` donde se guarda el nivel (ver `qualityStorageKey`). */
    private storageKey: string,
    private readonly onChange: (level: number) => void,
    /** Se llama una sola vez cuando ni el nivel más liviano llega a `TOO_SLOW_FPS`; `switchTo` la rearma. */
    private readonly onTooSlow?: () => void,
  ) {}

  /** Tiempo entre dos cuadros dibujados seguidos. */
  report(frameDtS: number): void {
    if (frameDtS <= 0 || frameDtS > MAX_COUNTED_FRAME_S) return;
    if (this.warmup > 0) {
      this.warmup--;
      return;
    }
    this.frames++;
    this.elapsedS += frameDtS;
    if (this.frames < WINDOW_FRAMES) return;

    const fps = this.frames / this.elapsedS;
    this.lastFps = fps;
    this.frames = 0;
    this.elapsedS = 0;

    this.checkTooSlow(fps);
    if (fps < LOW_FPS && this.level < QUALITY_LEVELS.length - 1) {
      // El nivel que acaba de fallar queda vetado: el techo es el de abajo.
      if (this.justUpgraded) this.ceiling = this.level + 1;
      this.change(this.level + 1);
    } else if (fps >= HIGH_FPS && this.level > this.ceiling) {
      this.goodWindows++;
      if (this.goodWindows >= GOOD_WINDOWS_TO_UPGRADE) {
        this.change(this.level - 1);
        this.justUpgraded = true;
        return;
      }
    } else {
      this.goodWindows = 0;
    }
    if (this.warmup === 0) this.justUpgraded = false;
  }

  /** Hubo cuadros sin dibujar (pausa, pantalla de inicio): se empieza a medir de nuevo. */
  interrupt(): void {
    this.frames = 0;
    this.elapsedS = 0;
  }

  private checkTooSlow(fps: number): void {
    if (this.level < QUALITY_LEVELS.length - 1 || fps >= TOO_SLOW_FPS) {
      this.slowWindows = 0;
      return;
    }
    this.slowWindows++;
    if (this.slowWindows >= TOO_SLOW_WINDOWS && !this.tooSlowNotified) {
      this.tooSlowNotified = true;
      this.onTooSlow?.();
    }
  }

  /** Cambio de modo: pasa a `level` y a su clave de guardado, sin guardar nada, y vuelve a medir desde cero. */
  switchTo(level: number, storageKey: string): void {
    this.level = level;
    this.storageKey = storageKey;
    this.restart();
    this.ceiling = 0;
    this.onChange(level);
  }

  private restart(): void {
    this.frames = 0;
    this.elapsedS = 0;
    this.warmup = WARMUP_FRAMES;
    this.goodWindows = 0;
    this.justUpgraded = false;
    this.slowWindows = 0;
    this.tooSlowNotified = false;
    this.lastFps = 0;
  }

  private change(level: number): void {
    this.level = level;
    this.warmup = WARMUP_FRAMES;
    this.goodWindows = 0;
    this.justUpgraded = false;
    this.slowWindows = 0;
    try {
      window.localStorage.setItem(this.storageKey, String(level));
    } catch {
      // Sin almacenamiento: no se recuerda.
    }
    this.onChange(level);
  }
}
