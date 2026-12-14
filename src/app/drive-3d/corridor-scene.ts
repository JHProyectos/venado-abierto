/**
 * Escena 3D del corredor: ruta, transversales, entorno, semáforos y el auto.
 * El aspecto sigue fotos reales de la Ruta 8 en Venado Tuerto: semáforos
 * colgados de brazos amarillos, cabezales con fondo amarillo y luces LED,
 * columnas de alumbrado, postes con cables y edificación baja y comercial.
 * No sabe nada de Angular; el componente le pasa el estado de los semáforos y
 * la posición del auto en cada cuadro.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CORRIDOR_LENGTH_M, QUINTANA_INDEX, TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import { CorridorLightState, LightColor, mainLightCountdownS } from '../traffic-model/light-timing';
import {
  NARROW_SECTION,
  ROAD_LAYOUT,
  RouteSample,
  carriagewayEdgeAt,
  hasTwoLanesAt,
  mainStopLineX,
  streetAxisX,
  transversalStopLineZ,
} from './drive-route';
import { disposeDracoLoader } from './draco-loader';
import { ENVIRONMENT_MODEL_FILE, type EnvironmentModels, type EnvironmentPieceName, loadEnvironmentModels } from './environment-models';
import { RoadsideKind, roadsideSegments } from './roadside-layout';
import { CABIN_MODEL_FILE, CAR_MODEL_FILES, CAR_MODEL_NAMES, CabinModel, CarModelName, CarModels, GraphicsMode, carModelFor, loadCabinModel, loadCarModels } from './car-models';
import { QUALITY_LEVELS, QualityGovernor, initialQualityLevel, isProbablyLowEnd, qualityStorageKey } from './render-quality';
import { HD_LOOK, hdLightLook } from './hd-look';
import { createAsphaltTexture, createGrassTexture, createWornPaintTexture } from './hd-textures';
import { SkyLook, currentHour, skyLookAt } from './sky-lighting';
import { TrafficCarPose } from './traffic-simulation';

export type CameraMode = 'chase' | 'driver' | 'aerial';

const SCENE_COLORS = {
  sky: 0xc9d6e2,
  grass: 0x7f8c55,
  asphalt: 0x5b5e62,
  transversalAsphalt: 0x63666a,
  curb: 0xc8c4b8,
  marking: 0xf2f2f2,
  /** Lomitas que separan los dos sentidos. */
  medianBump: 0xe0b52a,
  /** Brazos y postes de semáforo, amarillo como en las fotos. */
  signalArm: 0xd6b21c,
  signalBackplate: 0xe2bf1f,
  lightHousing: 0x141619,
  streetLightPole: 0x9aa0a6,
  utilityPole: 0x8d8a82,
  wire: 0x2a2a2a,
  treeTrunk: 0x5a4632,
  treeCrown: 0x4f6b35,
  carBody: 0xd8492f,
  carCabin: 0x22303d,
  /** El apurado: amarillo tipo taxi, para reconocerlo de lejos. */
  speederBody: 0xf2c200,
} as const;

/** Colores de los autos normales del tránsito: blancos, grises, negros y algunos colores apagados. */
const TRAFFIC_BODY_COLORS = [0xe9e9e6, 0x2a2d33, 0x9aa0a6, 0x1f4e8c, 0x6b6f75, 0xc9c9c4, 0x4a5d3a, 0x6e1e1e];

/** Largo y ancho de cada modelo de auto, para ubicar sus faros. */
const CAR_LAMP_LAYOUT: Record<CarModelName, { length: number; width: number }> = {
  sedan: { length: 4.3, width: 1.8 },
  hatch: { length: 3.9, width: 1.72 },
  pickup: { length: 5.3, width: 1.95 },
  furgon: { length: 4.9, width: 1.9 },
};

/** Máximo de autos del tránsito que se dibujan a la vez. */
const TRAFFIC_MAX_CARS = 64;

/** Medidas compartidas por el auto del usuario y los del tránsito. */
const CAR_SHAPE = {
  body: { length: 4.3, height: 0.8, width: 1.8, y: 0.65 },
  cabin: { length: 2.2, height: 0.65, width: 1.6, x: -0.3, y: 1.35 },
  wheelRadius: 0.34,
  wheelOffsets: [[1.35, 0.85], [1.35, -0.85], [-1.35, 0.85], [-1.35, -0.85]],
} as const;

/**
 * Interior del auto para la cámara de conductor, en coordenadas del auto
 * (+x adelante, -z a la izquierda, que es donde se sienta el conductor).
 */
const CAR_COCKPIT = {
  eye: { x: -0.15, y: 1.2, z: -0.38 },
  /** Grados que mira hacia abajo, para que el tablero quede arriba del panel de botones. */
  lookDownDeg: 4,
  /** Tablero: borde de atrás, borde de adelante y altura de arriba. */
  dashboard: { backX: 0.45, frontX: 0.85, topY: 1.0, width: 1.6 },
  /** Capó visto desde adentro, apenas más bajo que el tablero. */
  hood: { frontX: 2.15, topY: 0.98 },
  /** Marco de arriba del parabrisas. */
  windshieldTop: { x: 0.5, y: 1.55 },
  steeringWheel: { x: 0.3, y: 0.9, radius: 0.19 },
  color: 0x1c1f24,
} as const;

/** Luces LED: el verde de las fotos tira a celeste y el rojo a anaranjado. */
const LAMP_COLORS: Record<LightColor | 'arrow', { on: number; off: number }> = {
  red: { on: 0xff3a1a, off: 0x3a1410 },
  yellow: { on: 0xffb000, off: 0x3a2c0c },
  green: { on: 0x35f0d8, off: 0x0e3330 },
  arrow: { on: 0x35f0d8, off: 0x0e3330 },
};

const COUNTDOWN_TEXT_COLORS: Record<LightColor, string> = { red: '#ff3a1a', yellow: '#ffb000', green: '#35f0d8' };

/**
 * Luces de un semáforo. Varios cabezales pueden compartir el mismo juego (los
 * dos que cuelgan sobre los carriles de un mismo sentido se prenden igual).
 */
interface TrafficLightLamps {
  red: THREE.MeshBasicMaterial;
  yellow: THREE.MeshBasicMaterial;
  green: THREE.MeshBasicMaterial;
  arrow?: THREE.MeshBasicMaterial;
  /**
   * Resplandor de cada lámpara en cada cabezal, mientras se arma el semáforo.
   * Al unir las piezas pasan a ser puntos de \`bakedHalos\`.
   */
  halos: Record<LightColor, THREE.Sprite[]>;
  /** Pantalla con los segundos que le quedan al color actual. */
  countdownDisplay?: { context: CanvasRenderingContext2D; texture: THREE.CanvasTexture };
  current?: string;
  /** Dónde quedó cada lámpara al unir las piezas: una instancia de la malla de luces de su tramo. */
  bakedLamps: { mesh: THREE.InstancedMesh; index: number; kind: LampKind }[];
  /** Dónde quedó cada resplandor: un punto de la nube de resplandores; solo brillan los del color encendido. */
  bakedHalos: { index: number; color: LightColor }[];
}

type LampKind = LightColor | 'arrow';

type SignalHdPiece = 'semaforo_caja' | 'semaforo_fondo' | 'semaforo_poste' | 'semaforo_brazo';

/** Parte estática de un semáforo, con lo necesario para rehacerla con la forma HD (`piece`) o con la estándar. */
interface SignalStaticPart {
  material: THREE.Material;
  section: number;
  /** Geometría estándar, sin matriz. */
  geometry: THREE.BufferGeometry;
  /** Matriz de mundo de la parte. */
  matrix: THREE.Matrix4;
  piece?: SignalHdPiece;
  flipY: boolean;
}

/** Copia sin índice y solo con posición, normal y uv (los `uv` en cero si faltan), para poder unir piezas de distinto origen. */
function plainGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') geometry.deleteAttribute(name);
  }
  if (!geometry.getAttribute('uv')) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 2), 2));
  return geometry;
}

/**
 * A más de esta distancia del auto no se dibujan las pantallas de cuenta
 * regresiva: no se leen y cada una es una llamada de dibujo.
 */
const COUNTDOWN_VISIBLE_M = 250;

/** A menos de `FADE_NEAR_M` de la cámara un semáforo desaparece; entre ese valor y `FADE_FAR_M` se disuelve de a poco. */
const SIGNAL_FADE_NEAR_M = 2.5;
const SIGNAL_FADE_FAR_M = 8;

/**
 * Rompe la repetición de la textura del piso HD: mezcla dos lecturas de la misma textura (una girada
 * y a otra escala) según un ruido de baja frecuencia, y suma una variación de tono de decenas de metros.
 * Así no se ven las mismas manchas cada pocos metros. Los UV están en mosaicos (tamaños en `HD_LOOK`).
 */
function breakTextureRepetition<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `float hdHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hdNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hdHash(i), hdHash(i + vec2(1.0, 0.0)), f.x), mix(hdHash(i + vec2(0.0, 1.0)), hdHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec2 uvOther = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.37 + vec2(0.31, 0.57);
  float blendOther = smoothstep(0.3, 0.7, hdNoise(vMapUv * 0.11) * 0.65 + hdNoise(vMapUv * 0.37) * 0.35);
  vec4 sampledDiffuseColor = mix(texture2D(map, vMapUv), texture2D(map, uvOther), blendOther);
  sampledDiffuseColor.rgb *= 0.75 + 0.5 * (hdNoise(vMapUv * 0.031 + 7.0) * 0.6 + hdNoise(vMapUv * 0.09 + 3.0) * 0.4);
  diffuseColor *= sampledDiffuseColor;
#endif`,
      );
  };
  material.customProgramCacheKey = () => 'breakTextureRepetition';
  return material;
}

/**
 * Hace que el material se disuelva (con puntitos, sin transparencia ni orden de
 * dibujo) cuando la cámara está muy cerca: así el semáforo que pasa por
 * encima del auto no parece un choque. Va igual para mallas unidas e instancias.
 */
function fadeNearCamera<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying float vCameraDistance;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vCameraDistance = length(mvPosition.xyz);');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'varying float vCameraDistance;\nvoid main() {')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
  float proximityFade = smoothstep(${SIGNAL_FADE_NEAR_M.toFixed(2)}, ${SIGNAL_FADE_FAR_M.toFixed(2)}, vCameraDistance);
  float proximityNoise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (proximityFade < proximityNoise + 0.001) discard;`,
      );
  };
  material.customProgramCacheKey = () => 'fadeNearCamera';
  return material;
}

/** Hacia dónde miran las luces de un cabezal (hacia el conductor que se acerca), en el plano xz. */
interface Facing {
  x: number;
  z: number;
}

/** Generador pseudoaleatorio con semilla, para que el entorno no cambie entre recargas. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Distancia en x al eje de la transversal más cercana. */
function distanceToNearestStreet(x: number): number {
  return Math.min(...TRANSVERSAL_STREETS.map((_, i) => Math.abs(x - streetAxisX(i))));
}

/** Un tramo de un lado de la ruta con lo que hay al costado (ver `roadside-layout.ts`), ya en metros. */
interface RoadsideSpan {
  sideSign: 1 | -1;
  start: number;
  end: number;
  kind: RoadsideKind;
  frontYardM: number;
}

let roadsideSpansCache: RoadsideSpan[] | undefined;

/** Todos los tramos de los dos lados, cuadra por cuadra; lo que no tiene datos de la captura queda como `mixed`. */
function roadsideSpans(): RoadsideSpan[] {
  if (roadsideSpansCache) return roadsideSpansCache;
  const edges = [-ROAD_LAYOUT.corridorRunout, ...TRANSVERSAL_STREETS.map((_, i) => streetAxisX(i)), CORRIDOR_LENGTH_M + ROAD_LAYOUT.corridorRunout];
  const spans: RoadsideSpan[] = [];
  for (let b = 0; b < edges.length - 1; b++) {
    const blockStart = edges[b] + ROAD_LAYOUT.transversalHalfWidth + 6;
    const blockEnd = edges[b + 1] - ROAD_LAYOUT.transversalHalfWidth - 6;
    const length = blockEnd - blockStart;
    const streetName = b === 0 ? null : TRANSVERSAL_STREETS[b - 1].name;
    for (const sideSign of [1, -1] as const) {
      const segments = roadsideSegments(streetName, sideSign > 0 ? 'north' : 'south') ?? [{ from: 0, to: 1, kind: 'mixed' as const }];
      for (const segment of segments) {
        spans.push({
          sideSign,
          start: blockStart + segment.from * length,
          end: blockStart + segment.to * length,
          kind: segment.kind,
          frontYardM: segment.frontYardM ?? 0,
        });
      }
    }
  }
  roadsideSpansCache = spans;
  return spans;
}

/** Qué hay al costado de la ruta en `x`, de ese lado; `mixed` si no hay datos. */
function roadsideKindAt(x: number, sideSign: number): RoadsideKind {
  return roadsideSpans().find((span) => span.sideSign === sideSign && x >= span.start && x < span.end)?.kind ?? 'mixed';
}

const CORRIDOR_START_X =-ROAD_LAYOUT.corridorRunout - 50;
const CORRIDOR_END_X = CORRIDOR_LENGTH_M + ROAD_LAYOUT.corridorRunout + 50;

/** Distancias de la niebla: desde nearM empieza a tapar y en farM tapa todo. */
const SCENE_FOG = { nearM: 220, farM: 850 } as const;

/** Tipos de superficie del piso que en HD llevan textura. */
type GroundSurfaceKind = 'asphalt' | 'transversalAsphalt' | 'grass' | 'marking';
/** Metros que mide un mosaico de cada textura (los UV del piso están en mosaicos). */
const GROUND_TILE_M: Record<GroundSurfaceKind, number> = { asphalt: HD_LOOK.asphaltTileM, transversalAsphalt: HD_LOOK.asphaltTileM, grass: HD_LOOK.grassTileM, marking: HD_LOOK.markingTileM };

/** Segundos en que la cámara alcanza el rumbo del auto en una curva. */
const CAMERA_HEADING_SMOOTHING_S = 0.35;

/** Largo de cada tramo en que se parten los objetos repetidos, para no dibujar los que no se ven. */
const INSTANCED_SECTION_LENGTH_M = 300;

export class CorridorScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** No se dibuja nada más allá de la niebla: ahí ya no se ve y cada objeto lejano cuesta una llamada de dibujo. */
  private readonly camera = new THREE.PerspectiveCamera(65, 1, 0.3, SCENE_FOG.farM + 50);
  private readonly car = new THREE.Group();
  /** Carrocería y techo del auto rojo; se ocultan con la cámara de conductor. */
  private carBody!: THREE.Mesh;
  private carCabin!: THREE.Mesh;
  private readonly carCockpit = new THREE.Group();
  /** Cabina HD de la cámara de conductor; solo cuelga del auto mientras el modo es HD y el archivo bajó. */
  private hdCabin?: THREE.Group;
  private hdCabinModel?: Promise<CabinModel>;
  // Autos del tránsito: una sola llamada de dibujo por pieza para todos.
  private trafficBodies!: THREE.InstancedMesh;
  private trafficCabins!: THREE.InstancedMesh;
  private trafficWheels!: THREE.InstancedMesh;
  /** Autos del tránsito con los modelos de Blender; hasta que se descargan se usan las cajas de arriba. */
  private fleet?: Record<CarModelName, { paint: THREE.InstancedMesh; detail: THREE.InstancedMesh }>;
  private readonly fleetCounts: Record<CarModelName, number> = { sedan: 0, hatch: 0, pickup: 0, furgon: 0 };
  /** Piezas de caja del auto rojo, que se reemplazan cuando llega el modelo. */
  private readonly legacyCarParts: THREE.Object3D[] = [];
  /** Pintura y detalle del auto rojo con el modelo de Blender; se reemplazan al cambiar de juego de modelos. */
  private modelCarParts: THREE.Mesh[] = [];
  /** Juegos de modelos ya pedidos (o en camino), por modo de gráficos. */
  private readonly carModelSets = new Map<GraphicsMode, Promise<CarModels>>();
  private environmentModels?: Promise<EnvironmentModels>;
  /** Material de las piezas con color de vértice (edificio, marquesina, tablero); se crea al usar el entorno HD. */
  private environmentVertexColorMaterial?: THREE.MeshLambertMaterial;
  private graphicsMode: GraphicsMode = 'standard';
  /** Mallas de piso y calzada con su material estándar, para darles textura en HD. */
  private readonly groundSurfaces: { mesh: THREE.Mesh; kind: GroundSurfaceKind; standardMaterial: THREE.Material }[] = [];
  /** Materiales con textura del modo HD (uno por tipo de superficie y lado visible) y sus texturas; se crean al pasar a HD. */
  private readonly groundMaterialsHd = new Map<string, THREE.Material>();
  private asphaltTexture?: THREE.CanvasTexture;
  private wornPaintTexture?: THREE.CanvasTexture;
  private grassTexture?: THREE.CanvasTexture;
  /** Mapa de entorno del cielo para el brillo de la pintura HD; se crea la primera vez que se pasa a HD. */
  private paintEnvironment?: THREE.WebGLRenderTarget;
  /** Hasta dónde se dibuja con el nivel de calidad actual (metros); la niebla termina ahí. */
  private drawDistanceM: number = SCENE_FOG.farM;
  /** Último look del cielo aplicado, para recalcular las luces al cambiar de modo. */
  private skyLook?: SkyLook;
  /** Mallas instanciadas del entorno por pieza, con su geometría y material estándar, para cambiarlas en HD. */
  private readonly environmentPieces = new Map<
    EnvironmentPieceName,
    { meshes: THREE.InstancedMesh[]; standardGeometry: THREE.BufferGeometry; standardMaterial: THREE.Material }
  >();
  private readonly carModelPaintMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
  private readonly carModelDetailMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
  /** Interior de la cabina HD: con luz de relleno propia, porque el sol no entra y los plásticos oscuros se ven negros. */
  private readonly cabinInteriorMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x24272c });
  private readonly carModelRedMaterial = new THREE.MeshLambertMaterial({ color: SCENE_COLORS.carBody });
  /** Pintura con brillo (charol) del modo HD, para el tránsito y para el auto rojo. */
  private readonly carModelPaintHdMaterial = CorridorScene.createGlossyPaint(0xffffff);
  private readonly carModelRedHdMaterial = CorridorScene.createGlossyPaint(SCENE_COLORS.carBody);
  private readonly trafficCarMatrix = new THREE.Matrix4();
  private readonly trafficPartMatrix = new THREE.Matrix4();
  private readonly trafficColor = new THREE.Color();
  private readonly mainNorthLamps: TrafficLightLamps[] = [];
  private readonly mainSouthLamps: TrafficLightLamps[] = [];
  private readonly transversalLamps: TrafficLightLamps[][] = [];
  /** Rumbo con que se ubica la cámara: sigue al del auto con un pequeño retraso en las curvas. */
  private cameraHeading = 0;
  private cameraInitialized = false;
  private readonly cameraForward = new THREE.Vector3();
  private readonly cameraDesired = new THREE.Vector3();
  /** Corrimiento al costado del asiento del conductor. */
  private readonly cameraSide = new THREE.Vector3();
  private readonly cameraLookAt = new THREE.Vector3();
  private readonly haloMaterials = CorridorScene.createHaloMaterials();
  /** Semáforos recién armados, antes de unir sus piezas (\`bakeTrafficLights\`). */
  private readonly signalGroupsToBake: THREE.Group[] = [];
  /** Partes estáticas de los semáforos, para armar el juego HD sin volver a recorrer los grupos. */
  private readonly signalStaticParts: SignalStaticPart[] = [];
  /** Mallas unidas con la forma estándar y, aparte, las del juego HD; el cambio de modo alterna cuáles se ven. */
  private readonly signalStandardMeshes: THREE.Mesh[] = [];
  private signalHdGroup?: THREE.Group;
  private environmentModelsInUse?: EnvironmentModels;
  /** Resplandores de todas las lámparas, en una sola llamada de dibujo. */
  private haloPoints?: THREE.Points;
  private readonly haloColor = new THREE.Color();
  /** Pantallas de cuenta regresiva; solo se dibujan las cercanas al auto. */
  private readonly countdownScreens: THREE.Object3D[] = [];
  private readonly noLeftTurnMaterial = CorridorScene.createNoLeftTurnMaterial();
  private readonly hemiLight = new THREE.HemisphereLight(0xeef3fa, 0x5f6448, 1.7);
  private readonly sunLight = new THREE.DirectionalLight(0xffffff, 1.2);
  private readonly skyDome = CorridorScene.createSkyDome();
  /** Faros y luces de freno de todos los autos, en una sola llamada de dibujo; solo se ven de noche. */
  private readonly carLamps = this.createCarLamps();
  /** Luminarias de las columnas de alumbrado: se encienden de noche. */
  private readonly streetLightFixtureMaterial = new THREE.MeshLambertMaterial({ color: 0xdfe3e6 });
  private readonly qualityGovernor: QualityGovernor;
  /** Se llama una vez cuando el HD no llega al piso de cuadros por segundo ni en el nivel más liviano. */
  onHdTooSlow?: () => void;
  private viewWidth = 0;
  private viewHeight = 0;

  // Geometrías y materiales compartidos por todos los semáforos.
  private readonly signalArmMaterial = fadeNearCamera(new THREE.MeshLambertMaterial({ color: SCENE_COLORS.signalArm }));
  private readonly housingMaterial = fadeNearCamera(new THREE.MeshLambertMaterial({ color: SCENE_COLORS.lightHousing }));
  private readonly backplateMaterial = fadeNearCamera(new THREE.MeshLambertMaterial({ color: SCENE_COLORS.signalBackplate }));
  private readonly housingGeometry = new THREE.BoxGeometry(0.4, 1.3, 0.48);
  private readonly backplateGeometry = new THREE.BoxGeometry(0.04, 1.7, 0.82);
  private readonly lampGeometry = new THREE.CircleGeometry(0.17, 20);

  constructor(canvas: HTMLCanvasElement, graphicsMode: GraphicsMode = 'standard') {
    // El suavizado de bordes solo se nota en pantallas de baja densidad y en celulares flojos cuesta de más.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: window.devicePixelRatio <= 1.5 && !isProbablyLowEnd(),
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.scene.background = new THREE.Color(SCENE_COLORS.sky);
    this.scene.fog = new THREE.Fog(SCENE_COLORS.sky, SCENE_FOG.nearM, SCENE_FOG.farM);
    this.scene.add(this.hemiLight, this.sunLight, this.skyDome, this.carLamps);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -1000;
    this.setTimeOfDay(currentHour());
    // Cada modo tiene su propio nivel guardado; si después se cambia de modo, `setGraphicsMode` pasa al del otro.
    this.graphicsMode = graphicsMode;
    this.qualityGovernor = new QualityGovernor(initialQualityLevel(graphicsMode), qualityStorageKey(graphicsMode), (level) => this.applyQuality(level), () => {
      if (this.graphicsMode === 'hd') this.onHdTooSlow?.();
    });
    this.applyQuality(this.qualityGovernor.level);

    this.buildGround();
    this.buildCorridorRoad();
    this.buildCrosswalks();
    this.buildTransversalStreets();
    this.buildBuildingsAndSigns();
    this.buildTrees();
    this.buildStreetLights();
    this.buildUtilityPolesAndWires();
    this.buildTrafficLights();
    this.buildStreetNameSigns();
    this.buildCar();
    this.buildTrafficCars();
    // Los modelos se bajan en segundo plano; mientras tanto andan las cajas.
    this.setGraphicsMode(graphicsMode);
  }

  /**
   * Cambia entre los autos estándar y los HD. Cada archivo se baja una sola vez, y solo si se lo pide.
   * Si el HD no baja, se usan los estándar.
   */
  setGraphicsMode(mode: GraphicsMode): void {
    const changedMode = this.graphicsMode !== mode;
    this.graphicsMode = mode;
    if (changedMode) this.qualityGovernor.switchTo(initialQualityLevel(mode), qualityStorageKey(mode));
    this.applyGraphicsLook();
    // Si mientras bajaba se eligió otro modo, el que llega tarde no se usa.
    const use = (models: CarModels, modelsMode: GraphicsMode) => {
      if (this.graphicsMode === mode) this.useCarModels(models, modelsMode);
    };
    if (mode === 'standard') this.useEnvironmentModels(undefined);
    else this.loadEnvironmentModelSet().then((models) => {
      if (this.graphicsMode === mode) this.useEnvironmentModels(models);
    }, (error) => console.warn('No se pudo cargar el entorno HD; se usa el estándar.', error));
    if (mode === 'standard') this.useCabinModel(undefined);
    else this.loadCabinModelSet().then((model) => {
      if (this.graphicsMode === mode) this.useCabinModel(model);
    }, (error) => console.warn('No se pudo cargar la cabina HD; se usa la de cajas.', error));
    this.loadCarModelSet(mode).then((models) => use(models, mode), (error) => {
      console.warn(`No se pudieron cargar los autos 3D (${mode}).`, error);
      // Si el HD no baja, se ven los autos estándar con su pintura de siempre.
      if (mode !== 'standard') this.loadCarModelSet('standard').then((models) => use(models, 'standard'), () => undefined);
    });
  }

  private loadEnvironmentModelSet(): Promise<EnvironmentModels> {
    if (!this.environmentModels) {
      const promise = loadEnvironmentModels(ENVIRONMENT_MODEL_FILE);
      this.environmentModels = promise;
      // Si falla, se saca del caché para poder intentar de nuevo.
      promise.catch(() => { if (this.environmentModels === promise) this.environmentModels = undefined; });
    }
    return this.environmentModels;
  }

  /** Cambia la forma de cada pieza instanciada del entorno por la HD; sin `models` vuelve a la estándar. */
  private useEnvironmentModels(models: EnvironmentModels | undefined): void {
    const withVertexColor: readonly EnvironmentPieceName[] = ['edificio', 'marquesina', 'cartel_tablero'];
    this.environmentVertexColorMaterial ??= new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const [piece, entry] of this.environmentPieces) {
      for (const mesh of entry.meshes) {
        mesh.geometry = models ? models[piece] : entry.standardGeometry;
        mesh.material = models && withVertexColor.includes(piece) ? this.environmentVertexColorMaterial : entry.standardMaterial;
        mesh.computeBoundingSphere();
      }
    }
    this.environmentModelsInUse = models;
    this.applySignalModels();
  }

  /** Alterna los semáforos entre el juego estándar y el HD; el HD se arma la primera vez que hace falta. */
  private applySignalModels(): void {
    const models = this.environmentModelsInUse;
    if (models && !this.signalHdGroup && this.signalStaticParts.length > 0) this.signalHdGroup = this.buildSignalHdGroup(models);
    if (this.signalHdGroup) this.signalHdGroup.visible = !!models;
    for (const mesh of this.signalStandardMeshes) mesh.visible = !models;
  }

  /**
   * Segundo juego de mallas unidas de los semáforos: las piezas con versión HD van con su forma HD, escalada y
   * centrada en la caja de la forma estándar; las demás conservan la estándar.
   */
  private buildSignalHdGroup(models: EnvironmentModels): THREE.Group {
    const group = new THREE.Group();
    const placed = new THREE.Matrix4();
    const scaling = new THREE.Matrix4();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    const byMaterial = new Map<THREE.Material, Map<number, THREE.BufferGeometry[]>>();
    for (const part of this.signalStaticParts) {
      let geometry: THREE.BufferGeometry;
      if (part.piece) {
        const box = part.geometry.boundingBox ?? part.geometry.computeBoundingBox() ?? part.geometry.boundingBox!;
        box.getSize(size);
        box.getCenter(center);
        placed.copy(part.matrix).multiply(new THREE.Matrix4().makeTranslation(center.x, center.y, center.z));
        // El brazo HD lleva la escuadra del lado del poste; en el lado sur se lo gira, no se espeja.
        if (part.flipY) placed.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
        placed.multiply(scaling.makeScale(size.x, size.y, size.z));
        geometry = plainGeometry(models[part.piece]).applyMatrix4(placed);
      } else {
        geometry = plainGeometry(part.geometry).applyMatrix4(part.matrix);
      }
      const bySection = byMaterial.get(part.material) ?? new Map<number, THREE.BufferGeometry[]>();
      const geometries = bySection.get(part.section) ?? [];
      geometries.push(geometry);
      bySection.set(part.section, geometries);
      byMaterial.set(part.material, bySection);
    }
    for (const [material, bySection] of byMaterial) {
      for (const geometries of bySection.values()) {
        const merged = mergeGeometries(geometries);
        geometries.forEach((geometry) => geometry.dispose());
        if (merged) group.add(new THREE.Mesh(merged, material));
      }
    }
    this.scene.add(group);
    return group;
  }

  private loadCabinModelSet(): Promise<CabinModel> {
    if (!this.hdCabinModel) {
      const promise = loadCabinModel(CABIN_MODEL_FILE);
      this.hdCabinModel = promise;
      promise.catch(() => { if (this.hdCabinModel === promise) this.hdCabinModel = undefined; });
    }
    return this.hdCabinModel;
  }

  /** Pone la cabina HD en el auto rojo; sin `model` la saca y vuelve la de cajas. */
  private useCabinModel(model: CabinModel | undefined): void {
    if (!model) {
      if (this.hdCabin) this.car.remove(this.hdCabin);
      return;
    }
    if (!this.hdCabin) {
      this.hdCabin = new THREE.Group();
      this.hdCabin.add(
        new THREE.Mesh(model.hood, this.carModelRedHdMaterial),
        new THREE.Mesh(model.interior, this.cabinInteriorMaterial),
      );
      this.hdCabin.visible = false;
    }
    this.car.add(this.hdCabin);
  }

  private loadCarModelSet(mode: GraphicsMode): Promise<CarModels> {
    let promise = this.carModelSets.get(mode);
    if (!promise) {
      promise = loadCarModels(CAR_MODEL_FILES[mode]);
      this.carModelSets.set(mode, promise);
      // Si falla, se saca del caché para poder intentar de nuevo.
      promise.catch(() => this.carModelSets.delete(mode));
    }
    return promise;
  }

  /** `modelsMode` dice de qué modo son los modelos: el HD lleva pintura con brillo, el estándar la de siempre. */
  private useCarModels(models: CarModels, modelsMode: GraphicsMode): void {
    // Tránsito: una malla de pintura y otra de detalle por tipo, todas instanciadas.
    // Se puede llamar más de una vez (estándar y HD): primero se saca lo anterior. Las geometrías de
    // `models` no se descartan, así el mismo juego se puede volver a usar sin bajarlo otra vez.
    if (this.fleet) {
      for (const { paint, detail } of Object.values(this.fleet)) {
        this.scene.remove(paint, detail);
        paint.dispose();
        detail.dispose();
      }
    } else {
      for (const mesh of [this.trafficBodies, this.trafficCabins, this.trafficWheels]) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    }
    const hd = modelsMode === 'hd';
    const paintMaterial = hd ? this.carModelPaintHdMaterial : this.carModelPaintMaterial;
    const detailMaterial = this.carModelDetailMaterial;
    const fleet = {} as NonNullable<CorridorScene['fleet']>;
    for (const name of CAR_MODEL_NAMES) {
      const make = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
        const mesh = new THREE.InstancedMesh(geometry, material, TRAFFIC_MAX_CARS);
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.scene.add(mesh);
        return mesh;
      };
      fleet[name] = { paint: make(models[name].paint, paintMaterial), detail: make(models[name].detail, detailMaterial) };
      // Reserva el color por auto desde el principio.
      for (let i = 0; i < TRAFFIC_MAX_CARS; i++) fleet[name].paint.setColorAt(i, this.trafficColor.setHex(0xffffff));
    }
    this.fleet = fleet;

    // Auto rojo: el sedán pintado de rojo, en lugar de las cajas.
    // Si el juego anterior también era de modelos, sus piezas se reemplazan; la visibilidad (cámara de conductor) se conserva.
    const visible = this.carBody.visible;
    for (const part of this.legacyCarParts) this.car.remove(part);
    this.legacyCarParts.length = 0;
    for (const part of this.modelCarParts) this.car.remove(part);
    const paint = new THREE.Mesh(models.sedan.paint, hd ? this.carModelRedHdMaterial : this.carModelRedMaterial);
    const detail = new THREE.Mesh(models.sedan.detail, detailMaterial);
    paint.visible = visible;
    detail.visible = visible;
    this.car.add(paint, detail);
    this.modelCarParts = [paint, detail];
    this.carBody = paint;
    this.carCabin = detail;
  }

  resize(width: number, height: number): void {
    this.viewWidth = width;
    this.viewHeight = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  /** Aplica un nivel de calidad: resolución del dibujo y hasta dónde se ve. */
  private applyQuality(level: number): void {
    const { pixelRatioCap, drawDistanceM } = QUALITY_LEVELS[level];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap));
    if (this.viewWidth > 0) this.renderer.setSize(this.viewWidth, this.viewHeight, false);
    this.drawDistanceM = drawDistanceM;
    this.applyFog();
    this.camera.far = drawDistanceM + 50;
    this.camera.updateProjectionMatrix();
    this.skyDome.scale.setScalar(drawDistanceM * 0.9);
  }

  /** Tonemapping y luces según el modo: en HD, ACES y más contraste; en estándar, lo de siempre. */
  private applyGraphicsLook(): void {
    const hd = this.graphicsMode === 'hd';
    this.renderer.toneMapping = hd ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = hd ? HD_LOOK.toneMappingExposure : 1;
    const skyUniforms = this.skyDome.material.uniforms;
    skyUniforms['uHd'].value = hd ? 1 : 0;
    skyUniforms['uCloud'].value = HD_LOOK.cloudCover;
    skyUniforms['uHaze'].value = HD_LOOK.hazeHeight;
    this.applyLightIntensities();
    this.applyFog();
    this.applyGroundTextures();
    if (hd) this.applyPaintReflections();
  }

  /** Mapa de entorno chico (degradé de cielo y suelo con los colores de la hora) para los reflejos de la pintura HD. */
  private applyPaintReflections(): void {
    if (this.paintEnvironment || !this.skyLook) return;
    const geometry = new THREE.SphereGeometry(50, 16, 12);
    const position = geometry.getAttribute('position');
    const colors: number[] = [];
    const color = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const up = position.getY(i) / 50;
      if (up >= 0) color.copy(this.skyLook.horizon).lerp(this.skyLook.skyTop, Math.pow(up, 0.45));
      else color.copy(this.skyLook.horizon).lerp(this.skyLook.hemiGround, Math.min(1, -up * 3));
      colors.push(color.r, color.g, color.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    const sky = new THREE.Scene();
    sky.add(new THREE.Mesh(geometry, material));
    const generator = new THREE.PMREMGenerator(this.renderer);
    this.paintEnvironment = generator.fromScene(sky, 0.04);
    generator.dispose();
    geometry.dispose();
    material.dispose();
    for (const paint of [this.carModelPaintHdMaterial, this.carModelRedHdMaterial]) {
      paint.envMap = this.paintEnvironment.texture;
      paint.envMapIntensity = HD_LOOK.paintReflection;
      paint.needsUpdate = true;
    }
  }

  /** En HD el asfalto lleva textura; en estándar vuelve el material liso de siempre. */
  private applyGroundTextures(): void {
    const hd = this.graphicsMode === 'hd';
    if (hd && !this.asphaltTexture) {
      this.asphaltTexture = createAsphaltTexture();
      this.asphaltTexture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    }
    if (hd && !this.wornPaintTexture) this.wornPaintTexture = createWornPaintTexture();
    if (hd && !this.grassTexture) {
      this.grassTexture = createGrassTexture();
      this.grassTexture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    }
    for (const surface of this.groundSurfaces) {
      surface.mesh.material = hd ? this.groundMaterialHd(surface) : surface.standardMaterial;
    }
  }

  private groundMaterialHd(surface: { kind: GroundSurfaceKind; standardMaterial: THREE.Material }): THREE.Material {
    const { kind, standardMaterial } = surface;
    const key = `${kind}:${standardMaterial.side}`;
    let material: THREE.Material | undefined = this.groundMaterialsHd.get(key);
    if (!material) {
      if (kind === 'marking') {
        // Pintura gastada: blanco algo amarillento con huecos (la textura es el `alphaMap`).
        material = new THREE.MeshBasicMaterial({ color: HD_LOOK.markingColor, side: standardMaterial.side, alphaMap: this.wornPaintTexture, alphaTest: 0.5 });
      } else {
        const color = (standardMaterial as THREE.MeshLambertMaterial).color;
        material = breakTextureRepetition(new THREE.MeshLambertMaterial({ color, side: standardMaterial.side, map: kind === 'grass' ? this.grassTexture : this.asphaltTexture }));
      }
      this.groundMaterialsHd.set(key, material);
    }
    return material;
  }

  /** Registra mallas ya creadas (cajas instanciadas) como superficie de piso, para que en HD lleven textura. */
  private registerGround(meshes: THREE.Mesh[], kind: GroundSurfaceKind, standardMaterial: THREE.Material): void {
    for (const mesh of meshes) this.groundSurfaces.push({ mesh, kind, standardMaterial });
  }

  /** Niebla: hasta dónde se ve (según la calidad) y de qué color; en HD empieza antes y toma algo del color del cenit. */
  private applyFog(): void {
    const fog = this.scene.fog as THREE.Fog;
    const hd = this.graphicsMode === 'hd';
    fog.near = (this.drawDistanceM * SCENE_FOG.nearM * (hd ? HD_LOOK.fogNearScale : 1)) / SCENE_FOG.farM;
    fog.far = this.drawDistanceM;
    if (!this.skyLook) return;
    fog.color.copy(this.skyLook.horizon);
    if (hd) fog.color.lerp(this.skyLook.skyTop, HD_LOOK.fogZenithMix);
  }

  private applyLightIntensities(): void {
    if (!this.skyLook) return;
    const light = this.graphicsMode === 'hd' ? hdLightLook(this.skyLook) : this.skyLook;
    this.hemiLight.intensity = light.hemiIntensity;
    this.sunLight.intensity = light.sunIntensity;
  }

  /** Cielo, niebla y luces para una hora del día (0 a 24). */
  setTimeOfDay(hour: number): void {
    const look = skyLookAt(hour);
    (this.scene.background as THREE.Color).copy(look.horizon);
    this.hemiLight.color.copy(look.hemiSky);
    this.hemiLight.groundColor.copy(look.hemiGround);
    this.sunLight.color.copy(look.sunColor);
    this.skyLook = look;
    this.applyLightIntensities();
    this.applyFog();
    this.sunLight.position.copy(look.sunDirection).multiplyScalar(500);
    const uniforms = this.skyDome.material.uniforms;
    uniforms['uTop'].value.copy(look.skyTop);
    uniforms['uHorizon'].value.copy(look.horizon);
    uniforms['uSunColor'].value.copy(look.sunColor);
    uniforms['uSunDir'].value.copy(look.sunDirection);
    uniforms['uNight'].value = look.night;
    // De noche se prenden los faros de los autos.
    this.carLamps.visible = look.night > 0.15;
    (this.carLamps.material as THREE.PointsMaterial).opacity = Math.min(1, look.night * 1.2);
    // De noche se prenden las columnas de alumbrado.
    this.streetLightFixtureMaterial.emissive.setRGB(1, 0.82, 0.5).multiplyScalar(look.night);
  }

  updateLights(state: CorridorLightState): void {
    TRANSVERSAL_STREETS.forEach((_, i) => {
      this.applyLampState(this.mainNorthLamps[i], state.north[i].state, mainLightCountdownS(state.north[i]));
      this.applyLampState(
        this.mainSouthLamps[i],
        state.south[i].state,
        mainLightCountdownS(state.south[i]),
        state.southLeftTurn[i].state === 'green',
      );
      this.transversalLamps[i].forEach((lamps) =>
        this.applyLampState(lamps, state.transversal[i], state.transversalCountdown[i]),
      );
    });
  }

  /**
   * Ubica el auto y la cámara. La cámara va siempre a la misma distancia del
   * auto (si se quedara atrás un poco más o menos según el cuadro, el auto
   * temblaría en pantalla). Solo el rumbo se suaviza, según el tiempo real
   * transcurrido, para que las curvas no sean bruscas.
   */
  updateCar(sample: RouteSample, mode: CameraMode, snapCamera: boolean, frameDtS: number): void {
    this.car.position.set(sample.x, 0, sample.z);
    this.car.rotation.y = -sample.heading;
    this.placeCarLamps(0, sample.x, sample.z, sample.heading, 'sedan');

    if (snapCamera || !this.cameraInitialized || mode === 'driver') {
      this.cameraHeading = sample.heading;
      this.cameraInitialized = true;
    } else {
      const turn = Math.atan2(Math.sin(sample.heading - this.cameraHeading), Math.cos(sample.heading - this.cameraHeading));
      this.cameraHeading += turn * (1 - Math.exp(-Math.max(frameDtS, 0) / CAMERA_HEADING_SMOOTHING_S));
    }

    const forward = this.cameraForward.set(Math.cos(this.cameraHeading), 0, Math.sin(this.cameraHeading));
    const carPosition = this.car.position;
    const desired = this.cameraDesired;
    const lookAt = this.cameraLookAt;

    if (mode === 'driver') {
      // Desde el asiento del conductor: el +z local del auto es (-sin, cos) en el mundo, y eye.z < 0 es su izquierda.
      const { eye } = CAR_COCKPIT;
      desired
        .copy(carPosition)
        .addScaledVector(forward, eye.x)
        .add(this.cameraSide.set(-Math.sin(this.cameraHeading) * eye.z, 0, Math.cos(this.cameraHeading) * eye.z))
        .setY(eye.y);
      const lookAheadM = 40;
      lookAt.copy(desired).addScaledVector(forward, lookAheadM).setY(eye.y - lookAheadM * Math.tan((CAR_COCKPIT.lookDownDeg * Math.PI) / 180));
    } else if (mode === 'aerial') {
      // Bien alta y poco atrás: el auto queda abajo del centro, por encima del panel inferior.
      desired.copy(carPosition).addScaledVector(forward, -20).setY(65);
      lookAt.copy(carPosition).addScaledVector(forward, 18);
    } else {
      desired.copy(carPosition).addScaledVector(forward, -13).setY(5);
      lookAt.copy(carPosition).addScaledVector(forward, 25).setY(2.5);
    }

    // Desde adentro no se dibuja la carrocería (taparía el tablero): se ven el capó, el tablero y los parantes.
    this.carBody.visible = mode !== 'driver';
    this.carCabin.visible = mode !== 'driver';
    const hdCabinInUse = mode === 'driver' && this.hdCabin?.parent === this.car;
    if (this.hdCabin) this.hdCabin.visible = hdCabinInUse;
    this.carCockpit.visible = mode === 'driver' && !hdCabinInUse;
    this.camera.position.copy(desired);
    this.camera.lookAt(lookAt);

    for (const screen of this.countdownScreens) {
      screen.visible = Math.abs(screen.position.x - sample.x) < COUNTDOWN_VISIBLE_M;
    }
  }

  private createCarLamps(): THREE.Points {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((TRAFFIC_MAX_CARS + 1) * 4 * 3), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array((TRAFFIC_MAX_CARS + 1) * 4 * 3), 3));
    geometry.setDrawRange(0, 0);
    const lamps = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        map: this.haloMaterials.red.map,
        vertexColors: true,
        size: 0.8 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)),
        sizeAttenuation: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        fog: false,
      }),
    );
    lamps.frustumCulled = false;
    lamps.visible = false;
    return lamps;
  }

  /** Escribe los 4 puntos de luz (2 faros y 2 luces de atrás) de un auto en la posición `slot`. */
  private placeCarLamps(slot: number, x: number, z: number, heading: number, model: CarModelName): void {
    const { length, width } = CAR_LAMP_LAYOUT[model];
    const position = this.carLamps.geometry.getAttribute('position') as THREE.BufferAttribute;
    const color = this.carLamps.geometry.getAttribute('color') as THREE.BufferAttribute;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    for (let k = 0; k < 4; k++) {
      const front = k < 2;
      const lx = front ? length / 2 : -length / 2;
      const lz = (k % 2 === 0 ? -1 : 1) * (width / 2 - (front ? 0.3 : 0.28));
      const i = slot * 4 + k;
      position.setXYZ(i, x + cos * lx - sin * lz, front ? 0.6 : 0.68, z + sin * lx + cos * lz);
      if (front) color.setXYZ(i, 1, 0.94, 0.78);
      else color.setXYZ(i, 0.9, 0.12, 0.08);
    }
    position.needsUpdate = true;
    color.needsUpdate = true;
  }

  /** Ubica los autos del tránsito; los que sobran quedan sin dibujar. */
  updateTraffic(poses: TrafficCarPose[]): void {
    const count = Math.min(poses.length, TRAFFIC_MAX_CARS);
    const carMatrix = this.trafficCarMatrix;
    const part = this.trafficPartMatrix;
    const fleet = this.fleet;
    const counts = this.fleetCounts;
    this.carLamps.geometry.setDrawRange(0, (count + 1) * 4);
    for (const name of CAR_MODEL_NAMES) counts[name] = 0;
    for (let i = 0; i < count; i++) {
      const pose = poses[i];
      carMatrix.makeRotationY(-pose.heading).setPosition(pose.x, 0, pose.z);
      const bodyColor =
        pose.kind === 'speeder' ? SCENE_COLORS.speederBody : TRAFFIC_BODY_COLORS[pose.colorIndex % TRAFFIC_BODY_COLORS.length];
      // El apurado es siempre un sedán amarillo, para reconocerlo.
      const name = pose.kind === 'speeder' ? 'sedan' : carModelFor(pose.id);
      this.placeCarLamps(i + 1, pose.x, pose.z, pose.heading, name);
      if (fleet) {
        const slot = counts[name]++;
        fleet[name].paint.setMatrixAt(slot, carMatrix);
        fleet[name].detail.setMatrixAt(slot, carMatrix);
        fleet[name].paint.setColorAt(slot, this.trafficColor.setHex(bodyColor));
        continue;
      }
      this.trafficBodies.setMatrixAt(i, part.makeTranslation(0, CAR_SHAPE.body.y, 0).premultiply(carMatrix));
      this.trafficCabins.setMatrixAt(i, part.makeTranslation(CAR_SHAPE.cabin.x, CAR_SHAPE.cabin.y, 0).premultiply(carMatrix));
      CAR_SHAPE.wheelOffsets.forEach(([x, z], w) => {
        part.makeRotationX(Math.PI / 2).setPosition(x, CAR_SHAPE.wheelRadius, z).premultiply(carMatrix);
        this.trafficWheels.setMatrixAt(i * 4 + w, part);
      });
      this.trafficBodies.setColorAt(i, this.trafficColor.setHex(bodyColor));
    }
    if (fleet) {
      for (const name of CAR_MODEL_NAMES) {
        const { paint, detail } = fleet[name];
        paint.count = detail.count = counts[name];
        paint.instanceMatrix.needsUpdate = detail.instanceMatrix.needsUpdate = true;
        if (paint.instanceColor) paint.instanceColor.needsUpdate = true;
      }
      return;
    }
    this.trafficBodies.count = count;
    this.trafficCabins.count = count;
    this.trafficWheels.count = count * 4;
    for (const mesh of [this.trafficBodies, this.trafficCabins, this.trafficWheels]) mesh.instanceMatrix.needsUpdate = true;
    if (this.trafficBodies.instanceColor) this.trafficBodies.instanceColor.needsUpdate = true;
  }

  /**
   * Dibuja un cuadro. `frameDtS` es el tiempo desde el cuadro dibujado anterior,
   * o null si hubo una pausa (así no se toma como lentitud).
   */
  render(frameDtS: number | null): void {
    if (frameDtS === null) this.qualityGovernor.interrupt();
    else this.qualityGovernor.report(frameDtS);
    this.skyDome.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  /** Cuadros por segundo de la última ventana medida y nivel de calidad actual (para `?fps`). */
  qualityStats(): { fps: number; level: number } {
    return { fps: this.qualityGovernor.lastFps, level: this.qualityGovernor.level };
  }

  dispose(): void {
    disposeDracoLoader();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Sprite || object instanceof THREE.LineSegments || object instanceof THREE.Points) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material: THREE.Material & { map?: THREE.Texture | null }) => {
          material.map?.dispose();
          material.dispose();
        });
      }
    });
    this.hdCabin?.children.forEach((part) => (part as THREE.Mesh).geometry.dispose());
    this.groundSurfaces.forEach((surface) => surface.standardMaterial.dispose());
    this.groundMaterialsHd.forEach((material) => material.dispose());
    this.asphaltTexture?.dispose();
    this.wornPaintTexture?.dispose();
    this.grassTexture?.dispose();
    this.paintEnvironment?.dispose();
    this.renderer.dispose();
  }

  // ---------- Estado de las luces ----------

  private applyLampState(lamps: TrafficLightLamps, state: LightColor, countdownS: number | undefined, arrowOn = false): void {
    // Se muestran segundos enteros hacia arriba: "1" hasta el instante del cambio.
    const countdownText = countdownS === undefined ? '--' : String(Math.max(Math.ceil(countdownS), 0));
    const key = `${state}|${arrowOn}|${countdownText}`;
    if (lamps.current === key) return;
    lamps.current = key;
    lamps.red.color.setHex(state === 'red' ? LAMP_COLORS.red.on : LAMP_COLORS.red.off);
    lamps.yellow.color.setHex(state === 'yellow' ? LAMP_COLORS.yellow.on : LAMP_COLORS.yellow.off);
    lamps.green.color.setHex(state === 'green' ? LAMP_COLORS.green.on : LAMP_COLORS.green.off);
    lamps.arrow?.color.setHex(arrowOn ? LAMP_COLORS.arrow.on : LAMP_COLORS.arrow.off);
    for (const { mesh, index, kind } of lamps.bakedLamps) {
      mesh.setColorAt(index, lamps[kind]!.color);
      mesh.instanceColor!.needsUpdate = true;
    }
    if (this.haloPoints) {
      const haloColors = this.haloPoints.geometry.getAttribute('color') as THREE.BufferAttribute;
      for (const { index, color } of lamps.bakedHalos) {
        this.haloColor.setHex(color === state ? LAMP_COLORS[color].on : 0x000000);
        haloColors.setXYZ(index, this.haloColor.r, this.haloColor.g, this.haloColor.b);
      }
      haloColors.needsUpdate = true;
    }

    if (!lamps.countdownDisplay) return;
    const { context, texture } = lamps.countdownDisplay;
    const { width, height } = context.canvas;
    context.fillStyle = '#050607';
    context.fillRect(0, 0, width, height);
    context.fillStyle = COUNTDOWN_TEXT_COLORS[state];
    context.fillText(countdownText, width / 2, height / 2 + 4);
    texture.needsUpdate = true;
  }

  /** Cúpula de cielo: degradé del horizonte al cenit, resplandor del sol y estrellas de noche. */
  /** Pintura de auto con brillo: base algo rugosa y una capa de barniz. Sin mapa de entorno (llega en la parte 4 del plan HD). */
  private static createGlossyPaint(color: number): THREE.MeshPhysicalMaterial {
    return new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
  }

  private static createSkyDome(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uNight: { value: 0 },
        // Solo HD: 1 prende las nubes y la bruma del horizonte; con 0 el cielo es el de siempre.
        uHd: { value: 0 },
        uCloud: { value: 0.45 },
        uHaze: { value: 0.2 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uNight;
        uniform float uHd;
        uniform float uCloud;
        uniform float uHaze;
        float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float valueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float cloudNoise(vec2 p) {
          float sum = 0.0;
          float amp = 0.5;
          for (int k = 0; k < 4; k++) { sum += amp * valueNoise(p); p *= 2.03; amp *= 0.5; }
          return sum;
        }
        float hash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        void main() {
          vec3 d = normalize(vDir);
          float up = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uTop, pow(up, 0.45));
          if (uHd > 0.5) {
            // Nubes sobre un plano alto; de noche se apagan.
            vec2 plane = d.xz / max(d.y + 0.15, 0.05) * 2.2;
            float density = smoothstep(1.0 - uCloud, 1.0 - uCloud + 0.22, cloudNoise(plane));
            density *= smoothstep(0.02, 0.2, d.y) * (1.0 - uNight);
            vec3 cloudColor = mix(vec3(0.88), uSunColor, 0.35) * mix(0.72, 1.0, cloudNoise(plane * 3.0 + 7.0));
            cloudColor = mix(cloudColor, uHorizon, uNight);
            col = mix(col, cloudColor, density * 0.85);
            // Bruma más clara pegada al horizonte.
            col = mix(col, uHorizon + 0.06, (1.0 - smoothstep(0.0, uHaze, d.y)) * 0.5);
          }
          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * (pow(s, 6.0) * 0.22 + pow(s, 700.0) * 1.4);
          float star = step(0.997, hash(floor(d * 260.0))) * uNight * smoothstep(0.08, 0.35, up);
          col += vec3(star);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    return new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), material);
  }

  /** Un resplandor radial por color, compartido por todos los semáforos. */
  private static createHaloMaterials(): Record<LightColor, THREE.SpriteMaterial> {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    if (context) {
      const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, 'rgba(255,255,255,1)');
      gradient.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 64, 64);
    }
    const texture = new THREE.CanvasTexture(canvas);
    const makeMaterial = (color: number) =>
      new THREE.SpriteMaterial({ map: texture, color, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    return {
      red: makeMaterial(LAMP_COLORS.red.on),
      yellow: makeMaterial(LAMP_COLORS.yellow.on),
      green: makeMaterial(LAMP_COLORS.green.on),
    };
  }

  /** Cartel circular de "prohibido girar a la izquierda", como los que cuelgan de los brazos. */
  private static createNoLeftTurnMaterial(): THREE.MeshBasicMaterial {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (context) {
      const center = size / 2;
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.arc(center, center, 60, 0, Math.PI * 2);
      context.fill();
      // Flecha negra que dobla a la izquierda.
      context.strokeStyle = '#111111';
      context.fillStyle = '#111111';
      context.lineWidth = 11;
      context.beginPath();
      context.moveTo(center + 8, center + 34);
      context.lineTo(center + 8, center - 6);
      context.quadraticCurveTo(center + 8, center - 18, center - 6, center - 18);
      context.lineTo(center - 16, center - 18);
      context.stroke();
      context.beginPath();
      context.moveTo(center - 34, center - 18);
      context.lineTo(center - 14, center - 34);
      context.lineTo(center - 14, center - 2);
      context.closePath();
      context.fill();
      // Aro y barra rojos.
      context.strokeStyle = '#d4201c';
      context.lineWidth = 13;
      context.beginPath();
      context.arc(center, center, 53, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.moveTo(center - 37, center - 37);
      context.lineTo(center + 37, center + 37);
      context.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return fadeNearCamera(new THREE.MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.5 }));
  }

  // ---------- Piso y calzadas ----------

  /**
   * Plano horizontal de `x0..x1` por `z0..z1`, a la altura `y`. Con `surface` queda registrado para
   * llevar textura en HD; sus UV están en mosaicos (metros del mundo sobre el tamaño del mosaico).
   */
  private addFlatRect(x0: number, x1: number, z0: number, z1: number, y: number, color: number, surface?: GroundSurfaceKind): THREE.Mesh {
    const geometry = new THREE.PlaneGeometry(Math.abs(x1 - x0), Math.abs(z1 - z0));
    const [centerX, centerZ] = [(x0 + x1) / 2, (z0 + z1) / 2];
    const tileM = surface ? GROUND_TILE_M[surface] : 1;
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    // El plano se gira -90° sobre X: su Y local pasa a ser -Z del mundo.
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, (centerX + position.getX(i)) / tileM, (centerZ - position.getY(i)) / tileM);
    }
    const material = new THREE.MeshLambertMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(centerX, y, centerZ);
    this.scene.add(mesh);
    if (surface) this.groundSurfaces.push({ mesh, kind: surface, standardMaterial: material });
    return mesh;
  }

  /**
   * Franja horizontal de `x0` a `x1` cuyos bordes `zA(x)` y `zB(x)` siguen el
   * ancho de la ruta: recta en los dos tramos y curva en el ensanche de Sarmiento.
   */
  private addRoadStrip(x0: number, x1: number, zA: (x: number) => number, zB: (x: number) => number, y: number, color: number, surface?: GroundSurfaceKind): void {
    const taperSegments = 10;
    const taperXs = Array.from({ length: taperSegments + 1 }, (_, k) => NARROW_SECTION.endX + (NARROW_SECTION.taperLengthM * k) / taperSegments);
    const xs = [x0, ...taperXs.filter((x) => x > x0 && x < x1), x1];
    const positions: number[] = [];
    for (let k = 0; k < xs.length - 1; k++) {
      const [xa, xb] = [xs[k], xs[k + 1]];
      positions.push(xa, y, zA(xa), xb, y, zB(xb), xb, y, zA(xb));
      positions.push(xa, y, zA(xa), xa, y, zB(xa), xb, y, zB(xb));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const tileM = surface ? GROUND_TILE_M[surface] : 1;
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(positions.map((value, i) => (i % 3 === 1 ? 0 : value) / tileM).filter((_, i) => i % 3 !== 1), 2));
    const material = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    this.scene.add(mesh);
    if (surface) this.groundSurfaces.push({ mesh, kind: surface, standardMaterial: material });
  }

  /**
   * Muchas cajas iguales, una llamada de dibujo por tramo de ruta. Al partirlas
   * en tramos, three.js deja de dibujar los que quedan fuera de la cámara.
   */
  private addInstancedBoxes(
    boxes: { x: number; y: number; z: number; sx: number; sy: number; sz: number; color?: THREE.Color; rotationY?: number }[],
    material: THREE.Material,
    geometry: THREE.BufferGeometry = new THREE.BoxGeometry(1, 1, 1),
    piece?: EnvironmentPieceName,
  ): THREE.InstancedMesh[] {
    const meshes: THREE.InstancedMesh[] = [];
    const boxesBySection = new Map<number, typeof boxes>();
    for (const box of boxes) {
      const section = Math.floor(box.x / INSTANCED_SECTION_LENGTH_M);
      const sectionBoxes = boxesBySection.get(section);
      if (sectionBoxes) sectionBoxes.push(box);
      else boxesBySection.set(section, [box]);
    }
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    for (const sectionBoxes of boxesBySection.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, sectionBoxes.length);
      sectionBoxes.forEach((box, i) => {
        rotation.setFromAxisAngle(yAxis, box.rotationY ?? 0);
        matrix.compose(new THREE.Vector3(box.x, box.y, box.z), rotation, new THREE.Vector3(box.sx, box.sy, box.sz));
        mesh.setMatrixAt(i, matrix);
        if (box.color) mesh.setColorAt(i, box.color);
      });
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
      meshes.push(mesh);
    }
    if (piece) this.environmentPieces.set(piece, { meshes, standardGeometry: geometry, standardMaterial: material });
    return meshes;
  }

  private buildGround(): void {
    this.addFlatRect(-1200, CORRIDOR_LENGTH_M + 1200, -900, 900, -0.05, SCENE_COLORS.grass, 'grass');
  }

  private buildCorridorRoad(): void {
    const { medianHalfWidth, laneWidth } = ROAD_LAYOUT;
    const x0 = CORRIDOR_START_X;
    const x1 = CORRIDOR_END_X;
    const edge = carriagewayEdgeAt;

    // Hasta Sarmiento la calzada es de un carril por mano; después se ensancha a dos.
    this.addRoadStrip(x0, x1, (x) => -edge(x), (x) => edge(x), 0, SCENE_COLORS.asphalt, 'asphalt');
    // Cordón de hormigón al borde de la calzada; afuera, banquina de pasto.
    this.addRoadStrip(x0, x1, (x) => edge(x), (x) => edge(x) + 0.35, 0.06, SCENE_COLORS.curb);
    this.addRoadStrip(x0, x1, (x) => -edge(x) - 0.35, (x) => -edge(x), 0.06, SCENE_COLORS.curb);

    // Sin cantero: los dos sentidos solo los separa una fila de lomitas amarillas, cortada en cada cruce.
    const medianBumps: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    const bumpSpacing = 1.1;
    for (let x = x0; x < x1; x += bumpSpacing) {
      // Tampoco sobre las sendas peatonales: llegan hasta la línea de frenado.
      if (distanceToNearestStreet(x) < ROAD_LAYOUT.mainStopLineOffset + 0.5) continue;
      medianBumps.push({ x, y: 0, z: 0, sx: 0.8, sy: 0.12, sz: medianHalfWidth * 2 });
    }
    this.addInstancedBoxes(
      medianBumps,
      new THREE.MeshLambertMaterial({ color: SCENE_COLORS.medianBump }),
      // Pocas caras: son miles y desde el auto se ven chicas.
      new THREE.SphereGeometry(0.5, 8, 2, 0, Math.PI * 2, 0, Math.PI / 2),
    );

    // Líneas de carril blancas discontinuas (solo donde ya hay dos carriles) y bordes continuos.
    const dashSpacing = 9;
    const dashCount = Math.floor((x1 - x0) / dashSpacing);
    const laneDividerZ = medianHalfWidth + laneWidth;
    const twoLanesFromX = NARROW_SECTION.endX + NARROW_SECTION.taperLengthM;
    const dashes: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    for (let k = 0; k < dashCount; k++) {
      const x = x0 + k * dashSpacing;
      if (x - 1.5 < twoLanesFromX) continue;
      for (const z of [laneDividerZ, -laneDividerZ]) {
        dashes.push({ x, y: 0.03, z, sx: 3, sy: 0.01, sz: 0.15 });
      }
    }
    const dashMaterial = new THREE.MeshBasicMaterial({ color: SCENE_COLORS.marking });
    this.registerGround(this.addInstancedBoxes(dashes, dashMaterial), 'marking', dashMaterial);
    for (const sideSign of [1, -1]) {
      const lineZ = (x: number) => sideSign * (edge(x) - 0.3);
      this.addRoadStrip(x0, x1, (x) => lineZ(x) - 0.08, (x) => lineZ(x) + 0.08, 0.03, SCENE_COLORS.marking, 'marking');
    }

    // Líneas de frenado de la ruta.
    TRANSVERSAL_STREETS.forEach((_, i) => {
      const northX = mainStopLineX(i, 'north');
      const southX = mainStopLineX(i, 'south');
      this.addFlatRect(northX - 0.25, northX + 0.25, medianHalfWidth, edge(northX), 0.035, SCENE_COLORS.marking, 'marking');
      this.addFlatRect(southX - 0.25, southX + 0.25, -edge(southX), -medianHalfWidth, 0.035, SCENE_COLORS.marking, 'marking');
    });
  }

  /** Sendas peatonales a cada lado del cruce, entre la línea de frenado y la transversal. */
  private buildCrosswalks(): void {
    const { medianHalfWidth, transversalHalfWidth, mainStopLineOffset } = ROAD_LAYOUT;
    const crosswalkLength = mainStopLineOffset - transversalHalfWidth - 1;
    const stripes: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    TRANSVERSAL_STREETS.forEach((_, i) => {
      const axis = streetAxisX(i);
      for (const side of [-1, 1]) {
        const centerX = axis + side * (transversalHalfWidth + 0.5 + crosswalkLength / 2);
        const edgeZ = carriagewayEdgeAt(centerX);
        for (let z = medianHalfWidth + 0.6; z < edgeZ - 0.4; z += 1) {
          stripes.push({ x: centerX, y: 0.036, z, sx: crosswalkLength, sy: 0.01, sz: 0.5 });
          stripes.push({ x: centerX, y: 0.036, z: -z, sx: crosswalkLength, sy: 0.01, sz: 0.5 });
        }
      }
    });
    const stripeMaterial = new THREE.MeshBasicMaterial({ color: SCENE_COLORS.marking });
    this.registerGround(this.addInstancedBoxes(stripes, stripeMaterial), 'marking', stripeMaterial);
  }

  private buildTransversalStreets(): void {
    const { transversalHalfWidth, transversalLength } = ROAD_LAYOUT;
    TRANSVERSAL_STREETS.forEach((street, i) => {
      const x = streetAxisX(i);
      const carriagewayEdge = carriagewayEdgeAt(x);
      const stopLineZ = transversalStopLineZ(i);
      this.addFlatRect(x - transversalHalfWidth, x + transversalHalfWidth, -transversalLength - 30, -carriagewayEdge, 0.04, SCENE_COLORS.transversalAsphalt, 'transversalAsphalt');
      this.addFlatRect(x - transversalHalfWidth, x + transversalHalfWidth, carriagewayEdge, transversalLength + 30, 0.04, SCENE_COLORS.transversalAsphalt, 'transversalAsphalt');
      // El cruce sobre la ruta va con el mismo asfalto de la ruta, tapando lomitas y líneas.
      this.addFlatRect(x - transversalHalfWidth, x + transversalHalfWidth, -carriagewayEdge - 0.4, carriagewayEdge + 0.4, 0.041, SCENE_COLORS.asphalt, 'asphalt');
      if (street.lights.north) {
        this.addFlatRect(x - transversalHalfWidth, x + transversalHalfWidth, -stopLineZ - 0.25, -stopLineZ + 0.25, 0.05, SCENE_COLORS.marking, 'marking');
      }
      if (street.lights.south) {
        this.addFlatRect(x - transversalHalfWidth, x + transversalHalfWidth, stopLineZ - 0.25, stopLineZ + 0.25, 0.05, SCENE_COLORS.marking, 'marking');
      }
    });
  }

  // ---------- Entorno ----------

  /**
   * Edificación baja y comercial (galpones, locales de una o dos plantas), con
   * terrenos vacíos y carteles publicitarios altos al costado de la ruta.
   */
  private buildBuildingsAndSigns(): void {
    const random = seededRandom(8);
    const buildings: { x: number; y: number; z: number; sx: number; sy: number; sz: number; color: THREE.Color }[] = [];
    const fasciaBoards: typeof buildings = [];
    const billboards: typeof buildings = [];
    const billboardPoles: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    const brandColors = [0x1f5fbf, 0xd62828, 0xf2f2f2, 0xf4b400, 0x1b8a4c, 0x0b2a5b];

    for (const span of roadsideSpans()) {
      if (span.kind === 'trees') continue;
      const { sideSign, end: spanEnd, kind } = span;
      const isLarge = kind === 'warehouse';
      let x = span.start;
      while (x < spanEnd - 6) {
        const width = Math.min(isLarge ? 26 + random() * 20 : kind === 'building' ? 8 + random() * 12 : 10 + random() * 26, spanEnd - x);
        const hasBuilding = kind === 'mixed' ? random() >= 0.25 : kind !== 'open';
        if (hasBuilding) {
          const depth = isLarge ? 24 + random() * 20 : kind === 'building' ? 10 + random() * 12 : 12 + random() * 25;
          const height = isLarge ? 6 + random() * 3 : kind === 'building' ? 3.2 + random() * 3 : random() < 0.85 ? 3.2 + random() * 4.5 : 7 + random() * 5;
          // Retiro desde el eje: se acercan donde la ruta es más angosta.
          const setback = carriagewayEdgeAt(x + width / 2) + (kind === 'mixed' ? 12.7 + random() * 14 : 8 + random() * 5 + span.frontYardM);
          const centerZ = sideSign * (setback + depth / 2);
          const color = new THREE.Color().setHSL(0.07 + random() * 0.08, 0.08 + random() * 0.18, 0.62 + random() * 0.22);
          buildings.push({ x: x + width / 2, y: height / 2, z: centerZ, sx: width - 2, sy: height, sz: depth, color });
          // Cartel de fachada (marquesina) mirando a la ruta.
          if (random() < 0.6) {
            fasciaBoards.push({
              x: x + width / 2,
              y: height - 0.6,
              z: sideSign * (setback - 0.15),
              sx: (width - 2) * (0.5 + random() * 0.4),
              sy: 1.1,
              sz: 0.25,
              color: new THREE.Color(brandColors[Math.floor(random() * brandColors.length)]),
            });
          }
        }
        // Cartel publicitario alto sobre poste, cerca de la ruta.
        if (random() < 0.12) {
          const boardX = x + width / 2;
          const boardZ = sideSign * (carriagewayEdgeAt(boardX) + 9);
          const boardHeight = 6 + random() * 3;
          billboardPoles.push({ x: boardX, y: boardHeight / 2, z: boardZ, sx: 0.35, sy: boardHeight, sz: 0.35 });
          billboards.push({
            x: boardX,
            y: boardHeight + 1.2,
            z: boardZ,
            sx: 0.3,
            sy: 2.4,
            sz: 4.5 + random() * 2,
            color: new THREE.Color(brandColors[Math.floor(random() * brandColors.length)]),
            rotationY: 0,
          } as (typeof buildings)[number]);
        }
        x += width;
      }
    }

    const lambertWhite = () => new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.addInstancedBoxes(buildings, lambertWhite(), undefined, 'edificio');
    this.addInstancedBoxes(fasciaBoards, lambertWhite(), undefined, 'marquesina');
    // Los carteles altos se ven de costado desde la ruta: van girados 45° hacia el tránsito.
    this.addInstancedBoxes(
      billboards.map((board) => ({ ...board, rotationY: Math.PI / 4 * Math.sign(board.z) })),
      lambertWhite(),
      undefined,
      'cartel_tablero',
    );
    this.addInstancedBoxes(billboardPoles, new THREE.MeshLambertMaterial({ color: SCENE_COLORS.utilityPole }), undefined, 'cartel_poste');
  }

  private buildTrees(): void {
    const random = seededRandom(21);
    const trunks: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    const crowns: { x: number; y: number; z: number; sx: number; sy: number; sz: number; color: THREE.Color }[] = [];
    const addTree = (x: number, z: number): void => {
      const height = 4 + random() * 4;
      trunks.push({ x, y: height / 2, z, sx: 0.35, sy: height, sz: 0.35 });
      const crown = 3 + random() * 2.5;
      crowns.push({
        x,
        y: height + crown * 0.25,
        z,
        sx: crown,
        sy: crown * 0.85,
        sz: crown,
        color: new THREE.Color(SCENE_COLORS.treeCrown).offsetHSL(0, 0, (random() - 0.5) * 0.12),
      });
    };
    // Plazas y arboledas de la captura satelital: árboles seguidos, en dos filas a distinta distancia de la ruta.
    for (const span of roadsideSpans()) {
      if (span.kind !== 'trees') continue;
      for (let x = span.start + 3; x < span.end - 2; x += 6 + random() * 3) {
        addTree(x + random() * 2, span.sideSign * (carriagewayEdgeAt(x) + 7 + random() * 5));
        if (random() < 0.7) addTree(x + 3 + random() * 2, span.sideSign * (carriagewayEdgeAt(x) + 15 + random() * 10));
      }
    }
    for (let x = CORRIDOR_START_X; x < CORRIDOR_END_X; x += 14) {
      for (const sideSign of [1, -1]) {
        if (random() > 0.22 || distanceToNearestStreet(x) < 10 || roadsideKindAt(x, sideSign) !== 'mixed') continue;
        addTree(x, sideSign * (carriagewayEdgeAt(x) + 12 + random() * 6));
      }
    }
    this.addInstancedBoxes(trunks, new THREE.MeshLambertMaterial({ color: SCENE_COLORS.treeTrunk }), undefined, 'arbol_tronco');
    this.addInstancedBoxes(crowns, new THREE.MeshLambertMaterial({ color: 0xffffff }), new THREE.IcosahedronGeometry(0.5, 1), 'arbol_copa');
  }

  /** Columnas de alumbrado altas con brazo sobre la calzada, a los dos lados. */
  private buildStreetLights(): void {
    const poles: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rotationY?: number }[] = [];
    const arms: typeof poles = [];
    const fixtures: typeof poles = [];
    const poleHeight = 10;
    const armLength = 3;
    for (let x = CORRIDOR_START_X; x < CORRIDOR_END_X; x += 32) {
      for (const sideSign of [1, -1]) {
        // Las de un lado van corridas medio tramo respecto de las del otro.
        const poleX = x + (sideSign > 0 ? 0 : 16);
        if (distanceToNearestStreet(poleX) < 9) continue;
        const poleZ = sideSign * (carriagewayEdgeAt(poleX) + 1.2);
        poles.push({ x: poleX, y: poleHeight / 2, z: poleZ, sx: 0.22, sy: poleHeight, sz: 0.22 });
        // Gira 180° en el lado sur, para que la punta (con la luminaria) mire siempre hacia la calle; la caja estándar es simétrica.
        arms.push({ x: poleX, y: poleHeight - 0.1, z: poleZ - sideSign * (armLength / 2), sx: 0.12, sy: 0.12, sz: armLength, rotationY: sideSign > 0 ? 0 : Math.PI });
        fixtures.push({ x: poleX, y: poleHeight - 0.25, z: poleZ - sideSign * (armLength - 0.1), sx: 0.4, sy: 0.18, sz: 0.9 });
      }
    }
    const poleMaterial = new THREE.MeshLambertMaterial({ color: SCENE_COLORS.streetLightPole });
    this.addInstancedBoxes(poles, poleMaterial, new THREE.CylinderGeometry(0.5, 0.5, 1, 8), 'columna_poste');
    this.addInstancedBoxes(arms, poleMaterial, undefined, 'columna_brazo');
    this.addInstancedBoxes(fixtures, this.streetLightFixtureMaterial, undefined, 'columna_luminaria');
  }

  /** Postes de hormigón con cruceta y tres cables, a lo largo de la ruta. */
  private buildUtilityPolesAndWires(): void {
    const poleHeight = 9;
    const spacing = 45;
    const poles: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
    const crossarms: typeof poles = [];
    const wirePoints: number[] = [];
    const wireOffsets = [-0.8, 0, 0.8];
    const sag = 0.6;

    for (const sideSign of [1, -1]) {
      let previous: { x: number; z: number } | null = null;
      for (let x = CORRIDOR_START_X + (sideSign > 0 ? 0 : 20); x < CORRIDOR_END_X; x += spacing) {
        const poleZ = sideSign * (carriagewayEdgeAt(x) + 5);
        poles.push({ x, y: poleHeight / 2, z: poleZ, sx: 0.3, sy: poleHeight, sz: 0.3 });
        crossarms.push({ x, y: poleHeight - 0.4, z: poleZ, sx: 0.15, sy: 0.15, sz: 2 });
        if (previous !== null) {
          for (const offset of wireOffsets) {
            const segments = 6;
            for (let k = 0; k < segments; k++) {
              const a = k / segments;
              const b = (k + 1) / segments;
              // Catenaria aproximada con una parábola.
              const yA = poleHeight - 0.3 - sag * 4 * a * (1 - a);
              const yB = poleHeight - 0.3 - sag * 4 * b * (1 - b);
              const zA = previous.z + (poleZ - previous.z) * a;
              const zB = previous.z + (poleZ - previous.z) * b;
              wirePoints.push(previous.x + (x - previous.x) * a, yA, zA + offset);
              wirePoints.push(previous.x + (x - previous.x) * b, yB, zB + offset);
            }
          }
        }
        previous = { x, z: poleZ };
      }
    }
    const poleMaterial = new THREE.MeshLambertMaterial({ color: SCENE_COLORS.utilityPole });
    this.addInstancedBoxes(poles, poleMaterial, new THREE.CylinderGeometry(0.5, 0.6, 1, 6), 'poste_hormigon');
    this.addInstancedBoxes(crossarms, poleMaterial, undefined, 'poste_cruceta');
    const wireGeometry = new THREE.BufferGeometry();
    wireGeometry.setAttribute('position', new THREE.Float32BufferAttribute(wirePoints, 3));
    this.scene.add(new THREE.LineSegments(wireGeometry, new THREE.LineBasicMaterial({ color: SCENE_COLORS.wire })));
  }

  // ---------- Semáforos ----------

  private createLampSet(withArrow: boolean): TrafficLightLamps {
    const lampMaterial = (off: number) => new THREE.MeshBasicMaterial({ color: off, fog: false });
    return {
      red: lampMaterial(LAMP_COLORS.red.off),
      yellow: lampMaterial(LAMP_COLORS.yellow.off),
      green: lampMaterial(LAMP_COLORS.green.off),
      arrow: withArrow ? lampMaterial(LAMP_COLORS.arrow.off) : undefined,
      halos: { red: [], yellow: [], green: [] },
      bakedLamps: [],
      bakedHalos: [],
    };
  }

  /**
   * Une las piezas de todos los semáforos para dibujarlos con pocas llamadas:
   * - las fijas (postes, brazos, carcasas, fondos, carteles), en una malla por
   *   material y por tramo de ruta;
   * - las lámparas, en una malla de instancias por tramo, con el color de cada una;
   * - los resplandores, en una sola nube de puntos;
   * - las pantallas de cuenta regresiva quedan sueltas (cada una tiene su
   *   textura) y solo se dibujan cerca del auto.
   */
  private bakeTrafficLights(lampSets: TrafficLightLamps[]): void {
    const sectionOf = (x: number) => Math.floor(x / INSTANCED_SECTION_LENGTH_M);
    const staticMaterials = new Set<THREE.Material>([this.signalArmMaterial, this.housingMaterial, this.backplateMaterial, this.noLeftTurnMaterial]);
    const lampOwners = new Map<THREE.Material, { lamps: TrafficLightLamps; kind: LampKind }>();
    const haloOwners = new Map<THREE.Sprite, { lamps: TrafficLightLamps; color: LightColor }>();
    for (const lamps of lampSets) {
      for (const kind of ['red', 'yellow', 'green', 'arrow'] as const) {
        const material = lamps[kind];
        if (material) lampOwners.set(material, { lamps, kind });
      }
      for (const color of ['red', 'yellow', 'green'] as const) {
        lamps.halos[color].forEach((sprite) => haloOwners.set(sprite, { lamps, color }));
      }
    }

    const staticGeometries = new Map<THREE.Material, Map<number, THREE.BufferGeometry[]>>();
    const lampsBySection = new Map<number, { matrix: THREE.Matrix4; lamps: TrafficLightLamps; kind: LampKind }[]>();
    const haloPositions: number[] = [];
    const worldPosition = new THREE.Vector3();

    for (const group of this.signalGroupsToBake) {
      group.updateMatrixWorld(true);
      const parts: THREE.Object3D[] = [];
      group.traverse((part) => parts.push(part));
      for (const part of parts) {
        part.getWorldPosition(worldPosition);
        const section = sectionOf(worldPosition.x);
        if (part instanceof THREE.Sprite) {
          const owner = haloOwners.get(part);
          if (!owner) continue;
          owner.lamps.bakedHalos.push({ index: haloPositions.length / 3, color: owner.color });
          haloPositions.push(worldPosition.x, worldPosition.y, worldPosition.z);
        } else if (part instanceof THREE.Mesh) {
          const material = part.material as THREE.Material;
          const lampOwner = lampOwners.get(material);
          if (lampOwner) {
            const sectionLamps = lampsBySection.get(section) ?? [];
            sectionLamps.push({ matrix: part.matrixWorld.clone(), ...lampOwner });
            lampsBySection.set(section, sectionLamps);
          } else if (staticMaterials.has(material)) {
            const byMaterial = staticGeometries.get(material) ?? new Map<number, THREE.BufferGeometry[]>();
            const sectionGeometries = byMaterial.get(section) ?? [];
            sectionGeometries.push(part.geometry.clone().applyMatrix4(part.matrixWorld));
            const piece = part.userData['hdPiece'] as SignalHdPiece | undefined;
            this.signalStaticParts.push({
              material, section, geometry: part.geometry, matrix: part.matrixWorld.clone(), piece, flipY: !!part.userData['hdFlipY'],
            });
            byMaterial.set(section, sectionGeometries);
            staticGeometries.set(material, byMaterial);
          } else {
            // Pantalla de cuenta regresiva: queda suelta, en el mismo lugar.
            this.scene.attach(part);
            this.countdownScreens.push(part);
          }
        }
      }
    }
    this.signalGroupsToBake.length = 0;

    for (const [material, bySection] of staticGeometries) {
      for (const geometries of bySection.values()) {
        const merged = mergeGeometries(geometries);
        geometries.forEach((geometry) => geometry.dispose());
        if (merged) {
          const mesh = new THREE.Mesh(merged, material);
          this.signalStandardMeshes.push(mesh);
          this.scene.add(mesh);
        }
      }
    }
    this.applySignalModels();

    const lampMaterial = fadeNearCamera(new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
    for (const sectionLamps of lampsBySection.values()) {
      const mesh = new THREE.InstancedMesh(this.lampGeometry, lampMaterial, sectionLamps.length);
      sectionLamps.forEach(({ matrix, lamps, kind }, index) => {
        mesh.setMatrixAt(index, matrix);
        mesh.setColorAt(index, lamps[kind]!.color);
        lamps.bakedLamps.push({ mesh, index, kind });
      });
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
    }

    const haloGeometry = new THREE.BufferGeometry();
    haloGeometry.setAttribute('position', new THREE.Float32BufferAttribute(haloPositions, 3));
    // Negro = apagado: con mezcla aditiva no suma nada.
    haloGeometry.setAttribute('color', new THREE.Float32BufferAttribute(new Array(haloPositions.length).fill(0), 3));
    const haloSpriteSize = 1.4;
    this.haloPoints = new THREE.Points(
      haloGeometry,
      fadeNearCamera(new THREE.PointsMaterial({
        map: this.haloMaterials.red.map,
        vertexColors: true,
        // Un punto mide size / distancia en medias alturas de pantalla; un sprite, su tamaño / (distancia · tan(fov/2)).
        size: haloSpriteSize / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)),
        sizeAttenuation: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        fog: false,
      })),
    );
    this.scene.add(this.haloPoints);
  }

  /**
   * Un cabezal de tres luces con fondo amarillo. Su +x local apunta al
   * conductor, así que la izquierda del conductor es +z local.
   */
  private attachSignalHead(parent: THREE.Object3D, position: THREE.Vector3, facing: Facing, lamps: TrafficLightLamps, withArrow = false): THREE.Group {
    const head = new THREE.Group();
    head.position.copy(position);
    head.rotation.y = -Math.atan2(facing.z, facing.x);
    const housing = new THREE.Mesh(this.housingGeometry, this.housingMaterial);
    housing.userData['hdPiece'] = 'semaforo_caja';
    head.add(housing);
    const backplate = new THREE.Mesh(this.backplateGeometry, this.backplateMaterial);
    backplate.userData['hdPiece'] = 'semaforo_fondo';
    backplate.position.x = -0.22;
    head.add(backplate);

    const addLamp = (y: number, z: number, material: THREE.MeshBasicMaterial, haloColor?: LightColor) => {
      const lamp = new THREE.Mesh(this.lampGeometry, material);
      lamp.position.set(0.205, y, z);
      lamp.rotation.y = Math.PI / 2;
      head.add(lamp);
      if (haloColor) {
        const halo = new THREE.Sprite(this.haloMaterials[haloColor]);
        halo.position.set(0.3, y, z);
        halo.scale.set(1.4, 1.4, 1);
        halo.visible = false;
        head.add(halo);
        lamps.halos[haloColor].push(halo);
      }
    };
    addLamp(0.42, 0, lamps.red, 'red');
    addLamp(0, 0, lamps.yellow, 'yellow');
    addLamp(-0.42, 0, lamps.green, 'green');

    if (withArrow && lamps.arrow) {
      const arrowHousing = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.5), this.housingMaterial);
      arrowHousing.position.set(0, -0.42, 0.62);
      head.add(arrowHousing);
      addLamp(-0.42, 0.62, lamps.arrow);
    }
    parent.add(head);
    return head;
  }

  /** Pantalla con la cuenta regresiva de segundos, mirando hacia `facing`. */
  private attachCountdownDisplay(parent: THREE.Object3D, position: THREE.Vector3, facing: Facing, lamps: TrafficLightLamps): void {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 80;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.font = 'bold 68px ui-monospace, Consolas, monospace';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    const display = new THREE.Group();
    display.position.copy(position);
    display.rotation.y = -Math.atan2(facing.z, facing.x);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.7, 1.05), this.housingMaterial);
    display.add(housing);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.6), fadeNearCamera(new THREE.MeshBasicMaterial({ map: texture, fog: false })));
    screen.position.x = 0.18;
    screen.rotation.y = Math.PI / 2;
    display.add(screen);
    parent.add(display);
    lamps.countdownDisplay = { context, texture };
  }

  /**
   * Semáforo de la ruta: poste al costado y brazo amarillo que cruza la
   * calzada, con un cabezal colgado sobre cada carril y el cartel de
   * prohibido girar a la izquierda al lado. Hasta Sarmiento hay un solo carril
   * y por eso un solo cabezal.
   */
  private createMastArmSignal(streetIndex: number, direction: 'north' | 'south'): TrafficLightLamps {
    const { medianHalfWidth, laneWidth, mainStopLineOffset } = ROAD_LAYOUT;
    const sideSign = direction === 'north' ? 1 : -1;
    const facing: Facing = { x: -sideSign, z: 0 };
    // Del otro lado del cruce, para que el conductor detenido lo vea de frente.
    const poleX = streetAxisX(streetIndex) + sideSign * mainStopLineOffset;
    const poleZ = sideSign * (carriagewayEdgeAt(poleX) + 0.9);
    const hasTwoLanes = hasTwoLanesAt(mainStopLineX(streetIndex, direction));
    const armHeight = 6.8;
    const armInnerZ = sideSign * (medianHalfWidth + 0.6);
    const withArrow = direction === 'south' && streetIndex === QUINTANA_INDEX;
    const lamps = this.createLampSet(withArrow);

    const group = new THREE.Group();
    group.position.set(poleX, 0, 0);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, armHeight + 0.3, 10), this.signalArmMaterial);
    pole.userData['hdPiece'] = 'semaforo_poste';
    pole.position.set(0, (armHeight + 0.3) / 2, poleZ);
    group.add(pole);
    const armLength = Math.abs(poleZ - armInnerZ);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, armLength), this.signalArmMaterial);
    arm.userData['hdPiece'] = 'semaforo_brazo';
    // La pieza HD lleva la escuadra del lado +z; en el lado sur el poste está en -z.
    arm.userData['hdFlipY'] = sideSign < 0;
    arm.position.set(0, armHeight, (poleZ + armInnerZ) / 2);
    group.add(arm);

    const headY = armHeight - 0.95;
    const laneCenterDistances = hasTwoLanes ? [medianHalfWidth + laneWidth / 2, medianHalfWidth + laneWidth * 1.5] : [medianHalfWidth + laneWidth / 2];
    const laneCenters = laneCenterDistances.map((z) => sideSign * z);
    laneCenters.forEach((z) => {
      const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.06), this.signalArmMaterial);
      hanger.position.set(0, armHeight - 0.2, z);
      group.add(hanger);
      this.attachSignalHead(group, new THREE.Vector3(0, headY, z), facing, lamps, withArrow);
    });

    // En Quintana se permite el giro a la izquierda (tiene flecha), así que no lleva el cartel.
    if (!withArrow) {
      const sign = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), this.noLeftTurnMaterial);
      sign.position.set(-sideSign * 0.05, headY + 0.1, sideSign * (medianHalfWidth + laneWidth));
      sign.rotation.y = -Math.atan2(facing.z, facing.x) + Math.PI / 2;
      group.add(sign);
    }

    // Cuenta regresiva debajo del cabezal del carril derecho.
    this.attachCountdownDisplay(group, new THREE.Vector3(0, headY - 1.15, laneCenters[laneCenters.length - 1]), facing, lamps);
    this.signalGroupsToBake.push(group);
    return lamps;
  }

  /** Semáforo de transversal: poste amarillo en la esquina con un cabezal y su cuenta regresiva. */
  private createPostSignal(position: THREE.Vector3, facing: Facing): TrafficLightLamps {
    const lamps = this.createLampSet(false);
    const group = new THREE.Group();
    group.position.copy(position);
    const headY = 3.6;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, headY + 0.6, 8), this.signalArmMaterial);
    pole.userData['hdPiece'] = 'semaforo_poste';
    pole.position.y = (headY + 0.6) / 2;
    group.add(pole);
    const offset = new THREE.Vector3(facing.x * 0.3, 0, facing.z * 0.3);
    this.attachSignalHead(group, new THREE.Vector3(offset.x, headY, offset.z), facing, lamps);
    this.attachCountdownDisplay(group, new THREE.Vector3(offset.x, headY - 1.15, offset.z), facing, lamps);
    this.signalGroupsToBake.push(group);
    return lamps;
  }

  private buildTrafficLights(): void {
    const { transversalHalfWidth } = ROAD_LAYOUT;
    const farCornerOffsetX = transversalHalfWidth + 1;

    TRANSVERSAL_STREETS.forEach((street, i) => {
      const x = streetAxisX(i);
      // Sin cantero, el semáforo de la transversal va en la esquina de enfrente, cruzando la ruta.
      const farCornerZ = carriagewayEdgeAt(x) + 1.2;
      this.mainNorthLamps.push(this.createMastArmSignal(i, 'north'));
      this.mainSouthLamps.push(this.createMastArmSignal(i, 'south'));

      const transversal: TrafficLightLamps[] = [];
      if (street.lights.north) {
        // Se acerca desde z < 0 hacia +z; el semáforo está del otro lado de la ruta, a su derecha (-x).
        transversal.push(this.createPostSignal(new THREE.Vector3(x - farCornerOffsetX, 0, farCornerZ), { x: 0, z: -1 }));
      }
      if (street.lights.south) {
        // Se acerca desde z > 0 hacia -z; el semáforo está del otro lado de la ruta, a su derecha (+x).
        transversal.push(this.createPostSignal(new THREE.Vector3(x + farCornerOffsetX, 0, -farCornerZ), { x: 0, z: 1 }));
      }
      this.transversalLamps.push(transversal);
    });
    this.bakeTrafficLights([...this.mainNorthLamps, ...this.mainSouthLamps, ...this.transversalLamps.flat()]);
  }

  private buildStreetNameSigns(): void {
    TRANSVERSAL_STREETS.forEach((street, i) => {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 112;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.fillStyle = '#1b5e3a';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = '#ffffff';
      context.lineWidth = 6;
      context.strokeRect(6, 6, canvas.width - 12, canvas.height - 12);
      context.fillStyle = '#ffffff';
      context.font = 'bold 52px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(street.name, canvas.width / 2, canvas.height / 2 + 2, canvas.width - 40);

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
      sign.scale.set(9, 2, 1);
      sign.position.set(streetAxisX(i), 9.5, 0);
      this.scene.add(sign);
    });
  }

  private buildCar(): void {
    const { body: bodyShape, cabin: cabinShape, wheelRadius } = CAR_SHAPE;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(bodyShape.length, bodyShape.height, bodyShape.width),
      new THREE.MeshLambertMaterial({ color: SCENE_COLORS.carBody }),
    );
    body.position.y = bodyShape.y;
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(cabinShape.length, cabinShape.height, cabinShape.width),
      new THREE.MeshLambertMaterial({ color: SCENE_COLORS.carCabin }),
    );
    cabin.position.set(cabinShape.x, cabinShape.y, 0);
    this.carBody = body;
    this.carCabin = cabin;
    this.car.add(body, cabin);
    this.legacyCarParts.push(body, cabin);
    this.buildCarCockpit();
    const wheelGeometry = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.25, 14);
    const wheelMaterial = new THREE.MeshLambertMaterial({ color: 0x111111 });
    for (const [x, z] of CAR_SHAPE.wheelOffsets) {
      const wheel = new THREE.Mesh(wheelGeometry, wheelMaterial);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, wheelRadius, z);
      this.car.add(wheel);
      this.legacyCarParts.push(wheel);
    }
    this.scene.add(this.car);
  }

  /** Tablero, volante, parantes y marco del parabrisas; solo se ven con la cámara de conductor. */
  private buildCarCockpit(): void {
    const { eye, dashboard, hood, windshieldTop, steeringWheel, color } = CAR_COCKPIT;
    const hoodThickness = 0.2;
    const hoodMesh = new THREE.Mesh(
      new THREE.BoxGeometry(hood.frontX - dashboard.frontX, hoodThickness, CAR_SHAPE.body.width),
      new THREE.MeshLambertMaterial({ color: SCENE_COLORS.carBody }),
    );
    hoodMesh.position.set((dashboard.frontX + hood.frontX) / 2, hood.topY - hoodThickness / 2, 0);
    this.carCockpit.add(hoodMesh);
    const material = new THREE.MeshLambertMaterial({ color });
    const addBox = (length: number, height: number, width: number, x: number, y: number, z: number) => {
      const box = new THREE.Mesh(new THREE.BoxGeometry(length, height, width), material);
      box.position.set(x, y, z);
      this.carCockpit.add(box);
      return box;
    };

    const dashboardHeight = 0.3;
    addBox(dashboard.frontX - dashboard.backX, dashboardHeight, dashboard.width, (dashboard.backX + dashboard.frontX) / 2, dashboard.topY - dashboardHeight / 2, 0);
    addBox(0.12, 0.08, dashboard.width + 0.1, windshieldTop.x, windshieldTop.y, 0);

    // Parantes: del frente del tablero al marco de arriba, inclinados como el parabrisas.
    const pillarRun = dashboard.frontX - windshieldTop.x;
    const pillarRise = windshieldTop.y - dashboard.topY;
    const pillarLength = Math.hypot(pillarRun, pillarRise);
    for (const side of [1, -1]) {
      const pillar = addBox(0.09, pillarLength, 0.09, (dashboard.frontX + windshieldTop.x) / 2, (dashboard.topY + windshieldTop.y) / 2, (side * dashboard.width) / 2);
      pillar.rotation.z = Math.atan2(pillarRun, pillarRise);
    }

    // Volante frente al conductor, de cara a él.
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(steeringWheel.radius, 0.025, 6, 20), material);
    wheel.position.set(steeringWheel.x, steeringWheel.y, eye.z);
    wheel.rotation.y = Math.PI / 2;
    this.carCockpit.add(wheel);

    this.addCockpitCabin(addBox);

    this.carCockpit.visible = false;
    this.car.add(this.carCockpit);
  }

  /**
   * Puertas, apoyabrazos, montantes, techo y espejos del interior: lo que se ve
   * al mirar hacia los costados y hacia arriba. Medidas en el sistema del auto.
   */
  private addCockpitCabin(
    addBox: (length: number, height: number, width: number, x: number, y: number, z: number) => THREE.Mesh,
  ): void {
    const { windshieldTop, dashboard } = CAR_COCKPIT;
    const doorX = { front: dashboard.backX + 0.35, back: -1.15 };
    const doorLength = doorX.front - doorX.back;
    const doorCenterX = (doorX.front + doorX.back) / 2;
    const sideZ = 0.84;
    const beltY = 0.98;
    const roofY = windshieldTop.y - 0.02;

    const panel = new THREE.MeshLambertMaterial({ color: 0x2a2d33 });
    const trim = new THREE.MeshLambertMaterial({ color: 0x14161a });
    const headliner = new THREE.MeshLambertMaterial({ color: 0x4a4d52 });
    const add = (material: THREE.Material, length: number, height: number, width: number, x: number, y: number, z: number) => {
      const mesh = addBox(length, height, width, x, y, z);
      mesh.material = material;
      return mesh;
    };

    for (const side of [-1, 1]) {
      const z = side * sideZ;
      // Panel de la puerta, de abajo hasta la línea de ventanillas, y su borde de arriba.
      add(panel, doorLength, beltY - 0.45, 0.06, doorCenterX, (beltY + 0.45) / 2, z);
      add(trim, doorLength, 0.05, 0.1, doorCenterX, beltY, z);
      // Apoyabrazos y manija.
      add(trim, 0.85, 0.08, 0.12, doorCenterX - 0.15, beltY - 0.12, z - side * 0.05);
      add(trim, 0.25, 0.05, 0.05, doorCenterX - 0.55, beltY - 0.25, z - side * 0.03);
      // Montantes: el del medio y el de atrás; y el riel del techo.
      add(trim, 0.1, roofY - beltY, 0.08, -0.55, (roofY + beltY) / 2, side * 0.78);
      add(trim, 0.12, roofY - beltY, 0.08, doorX.back, (roofY + beltY) / 2, side * 0.76);
      add(trim, windshieldTop.x - doorX.back, 0.06, 0.07, (windshieldTop.x + doorX.back) / 2, roofY, side * 0.74);
      // Espejo exterior, visto a través de la ventanilla.
      add(panel, 0.1, 0.17, 0.22, dashboard.frontX + 0.2, beltY + 0.05, side * 1.02);
      add(trim, 0.04, 0.05, 0.1, dashboard.frontX + 0.2, beltY - 0.02, side * 0.92);
    }
    // Techo interior y espejo retrovisor.
    add(headliner, windshieldTop.x - doorX.back, 0.04, 1.5, (windshieldTop.x + doorX.back) / 2, roofY + 0.02, 0);
    add(trim, 0.05, 0.07, 0.24, windshieldTop.x - 0.1, roofY - 0.12, -0.05);
    add(trim, 0.03, 0.12, 0.03, windshieldTop.x - 0.05, roofY - 0.05, -0.05);
  }

  private buildTrafficCars(): void {
    const { body, cabin, wheelRadius } = CAR_SHAPE;
    const createParts = (geometry: THREE.BufferGeometry, color: number, capacity: number) => {
      const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial({ color }), capacity);
      // Los autos se mueven por todo el corredor: no se recorta por la caja inicial.
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);
      return mesh;
    };
    this.trafficBodies = createParts(new THREE.BoxGeometry(body.length, body.height, body.width), 0xffffff, TRAFFIC_MAX_CARS);
    // Reserva los colores por auto desde el principio.
    for (let i = 0; i < TRAFFIC_MAX_CARS; i++) this.trafficBodies.setColorAt(i, this.trafficColor.setHex(TRAFFIC_BODY_COLORS[0]));
    this.trafficCabins = createParts(new THREE.BoxGeometry(cabin.length, cabin.height, cabin.width), SCENE_COLORS.carCabin, TRAFFIC_MAX_CARS);
    this.trafficWheels = createParts(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.25, 10), 0x111111, TRAFFIC_MAX_CARS * 4);
  }
}
