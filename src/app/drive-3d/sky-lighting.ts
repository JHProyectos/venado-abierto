/**
 * Cielo y luz según la hora del día. Son funciones puras: dada una hora
 * (0 a 24, con decimales) devuelven colores e intensidades interpolando entre
 * unas pocas horas clave. La escena las aplica con `setTimeOfDay`.
 */
import * as THREE from 'three';

export interface SkyLook {
  /** Color del cielo en lo más alto. */
  skyTop: THREE.Color;
  /** Color en el horizonte; también es el de la niebla. */
  horizon: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  /** 0 de día, 1 de noche cerrada: prende las columnas de alumbrado y las estrellas. */
  night: number;
  /** Dirección hacia el sol (o la luna de noche), normalizada. */
  sunDirection: THREE.Vector3;
}

interface Keyframe {
  hour: number;
  skyTop: number;
  horizon: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  night: number;
}

const NIGHT: Omit<Keyframe, 'hour'> = {
  skyTop: 0x0c1636,
  horizon: 0x2c3d66,
  hemiSky: 0xa4b8ec,
  hemiGround: 0x56607e,
  // De noche no se llega a oscuro total: hay que poder manejar.
  hemiIntensity: 1.75,
  sunColor: 0xb8caff,
  sunIntensity: 0.9,
  night: 1,
};

/** Las horas van de menor a mayor; 24 repite la de 0 para que dé la vuelta. */
const KEYFRAMES: readonly Keyframe[] = [
  { hour: 0, ...NIGHT },
  { hour: 5.5, ...NIGHT },
  { hour: 6.5, skyTop: 0x3f5f98, horizon: 0xf0b38a, hemiSky: 0xc9d1e6, hemiGround: 0x5f6448, hemiIntensity: 1.25, sunColor: 0xffc08a, sunIntensity: 0.8, night: 0.35 },
  { hour: 8.5, skyTop: 0x5d8fcf, horizon: 0xcfdde9, hemiSky: 0xeef3fa, hemiGround: 0x5f6448, hemiIntensity: 1.6, sunColor: 0xfff1dc, sunIntensity: 1.1, night: 0 },
  { hour: 12, skyTop: 0x6c9bd3, horizon: 0xc9d6e2, hemiSky: 0xeef3fa, hemiGround: 0x5f6448, hemiIntensity: 1.7, sunColor: 0xffffff, sunIntensity: 1.2, night: 0 },
  { hour: 17, skyTop: 0x6c9bd3, horizon: 0xcdd6dd, hemiSky: 0xf0f1f2, hemiGround: 0x5f6448, hemiIntensity: 1.65, sunColor: 0xfff4e0, sunIntensity: 1.15, night: 0 },
  { hour: 19, skyTop: 0x4e6aa0, horizon: 0xf0b27a, hemiSky: 0xf3d9c0, hemiGround: 0x5f5a48, hemiIntensity: 1.4, sunColor: 0xffb37a, sunIntensity: 1.0, night: 0.1 },
  { hour: 20.3, skyTop: 0x2a3566, horizon: 0xd9786a, hemiSky: 0xaab2d4, hemiGround: 0x4c4a56, hemiIntensity: 1.35, sunColor: 0xff8a5a, sunIntensity: 0.55, night: 0.6 },
  { hour: 21.4, ...NIGHT },
  { hour: 24, ...NIGHT },
];

/** Salida y puesta del sol, para ubicarlo en el cielo. */
const SUNRISE_H = 6;
const SUNSET_H = 20;

const keyframeColors = new Map<number, THREE.Color>();
function color(hex: number): THREE.Color {
  let cached = keyframeColors.get(hex);
  if (!cached) {
    cached = new THREE.Color(hex);
    keyframeColors.set(hex, cached);
  }
  return cached;
}

/** Cielo y luz para una hora (0 a 24). */
export function skyLookAt(hour: number): SkyLook {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYFRAMES.length - 2 && h >= KEYFRAMES[i + 1].hour) i++;
  const a = KEYFRAMES[i];
  const b = KEYFRAMES[i + 1];
  const t = (h - a.hour) / (b.hour - a.hour);
  const mix = (x: number, y: number) => x + (y - x) * t;
  const mixColor = (x: number, y: number) => new THREE.Color().copy(color(x)).lerp(color(y), t);

  // De día el sol recorre el cielo; de noche queda fija la luna, alta.
  const daylight = h >= SUNRISE_H && h <= SUNSET_H;
  const arc = daylight ? ((h - SUNRISE_H) / (SUNSET_H - SUNRISE_H)) * Math.PI : Math.PI * 0.35;
  // Nunca por debajo de unos 20°: la luz que viene de abajo del suelo no ilumina nada.
  const elevation = Math.max(Math.sin(arc), 0.35);
  const sunDirection = new THREE.Vector3(-Math.cos(arc), elevation, 0.5).normalize();

  return {
    skyTop: mixColor(a.skyTop, b.skyTop),
    horizon: mixColor(a.horizon, b.horizon),
    hemiSky: mixColor(a.hemiSky, b.hemiSky),
    hemiGround: mixColor(a.hemiGround, b.hemiGround),
    hemiIntensity: mix(a.hemiIntensity, b.hemiIntensity),
    sunColor: mixColor(a.sunColor, b.sunColor),
    sunIntensity: mix(a.sunIntensity, b.sunIntensity),
    night: mix(a.night, b.night),
    sunDirection,
  };
}

/**
 * Hora local actual con decimales. Para probar otra hora se puede agregar
 * `?hora=21` (o `?hora=7.5`) a la dirección.
 */
export function currentHour(): number {
  const forced = Number(new URLSearchParams(window.location.search).get('hora'));
  if (new URLSearchParams(window.location.search).has('hora') && Number.isFinite(forced) && forced >= 0 && forced <= 24) {
    return forced;
  }
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}
