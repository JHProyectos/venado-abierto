import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe, LowerCasePipe } from '@angular/common';
import { CORRIDOR_LENGTH_M, TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import {
  CorridorLightState,
  DEFAULT_LIGHT_TIMING,
  LightColor,
  corridorLightState,
  cycleLengthS,
  mainLightCountdownS,
} from '../traffic-model/light-timing';
import { GraphicsMode } from './car-models';
import { CameraMode, CorridorScene } from './corridor-scene';
import { currentHour } from './sky-lighting';
import { DriveEntryPickerComponent } from './drive-entry-picker.component';
import { LightChangeBannerComponent } from './light-change-banner.component';
import { isProbablyLowEnd } from './render-quality';
import { PROTAGONIST_LANE_CHANGE_M, ProtagonistView, SpeederResult, TrafficLevel, TrafficSimulation } from './traffic-simulation';
import {
  CorridorLane,
  DriveRoute,
  ROAD_LAYOUT,
  availableDriveEntries,
  buildCorridorLaneRoute,
  buildDriveRoute,
  mainStopLineX,
  passedControlKeys,
  planRightTurn,
  withoutPassedControls,
} from './drive-route';
import {
  DriverInput,
  VehicleState,
  controlLightColor,
  FUEL_ESTIMATE,
  extraFuelLiters,
  initialVehicleState,
  nextControlAhead,
  stepVehicle,
} from './vehicle-driving';

type DrivePhase = 'setup' | 'driving' | 'finished';

interface NextLightChange {
  color: LightColor;
  streetName: string;
  /** Cambia en cada aviso, para que la animación vuelva a empezar. */
  serial: number;
}

const NEXT_LIGHT_CHANGE_VISIBLE_MS = 2200;

/** Aviso corto en el centro de la pantalla: rojo para lo malo, verde para lo bueno. */
interface DriveEvent {
  text: string;
  tone: 'bad' | 'good';
}

interface DriveHud {
  speedKmh: number;
  clockS: number;
  cycleSecond: number;
  distanceLeftM: number;
  nextLight?: {
    streetName: string;
    isTransversal: boolean;
    distanceM: number;
    color: LightColor;
    countdownS?: number;
    colorOnArrivalAtWaveSpeed: LightColor;
    colorOnArrivalAtCurrentSpeed?: LightColor;
  };
  minimapCarPercent: number;
  minimapColors: LightColor[];
  vehicle: VehicleState;
  /** Flujo suavizado de autos por hora; no hay sin tránsito. */
  trafficFlowPerHour?: number;
  /** Calle donde se va a doblar, mientras el giro está puesto y la curva no empezó. */
  turnStreetName?: string;
}

export type TrafficChoice = TrafficLevel | 'none';

/** Dónde se recuerda el modo de gráficos (estándar o HD) en el dispositivo. */
const GRAPHICS_MODE_STORAGE_KEY = 'venado-abierto.modo';

function loadGraphicsMode(): GraphicsMode {
  try {
    return window.localStorage.getItem(GRAPHICS_MODE_STORAGE_KEY) === 'hd' ? 'hd' : 'standard';
  } catch {
    // Sin almacenamiento (modo privado): estándar.
    return 'standard';
  }
}

const CAMERA_MODES: CameraMode[] = ['chase', 'driver', 'aerial'];
const CAMERA_MODE_LABELS: Record<CameraMode, string> = { chase: 'Detrás', driver: 'Conductor', aerial: 'Aérea' };
const MINIMAP_MIN_X = -ROAD_LAYOUT.corridorRunout;
const MINIMAP_MAX_X = CORRIDOR_LENGTH_M + ROAD_LAYOUT.corridorRunout;
const HUD_REFRESH_MS = 100;
/**
 * Segundo del ciclo con que arranca la simulación. Entrando por Chile hacia el norte con el
 * piloto automático, entre el 59 y el 94 se cruza todo sin parar; en el 0 se para una vez.
 */
const DEFAULT_START_CYCLE_SECOND = 33;
/** Pasar la velocidad de la onda verde por más de esto ya cuenta como manejar apurado. */
const HURRIED_MARGIN_KMH = 10;
/** "Al azar" nunca arranca antes de este segundo del ciclo. */
const RANDOM_START_MIN_CYCLE_SECOND = 10;
/** Segundos de simulación con que se suaviza el contador de flujo, para que no salte con cada auto. */
const TRAFFIC_FLOW_SMOOTHING_S = 10;

function minimapPercent(x: number): number {
  return Math.min(100, Math.max(0, ((x - MINIMAP_MIN_X) / (MINIMAP_MAX_X - MINIMAP_MIN_X)) * 100));
}

@Component({
  selector: 'app-drive-3d',
  templateUrl: './drive-3d.component.html',
  styleUrl: './drive-3d.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, LowerCasePipe, LightChangeBannerComponent, DriveEntryPickerComponent],
})
export class Drive3dComponent implements AfterViewInit, OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly sceneCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('sceneCanvas');
  private readonly sceneHost = viewChild.required<ElementRef<HTMLElement>>('sceneHost');

  readonly lightTiming = DEFAULT_LIGHT_TIMING;
  readonly waveSpeedMps = (DEFAULT_LIGHT_TIMING.greenWaveSpeedKmh * 1000) / 3600;
  readonly cycleLength = cycleLengthS(DEFAULT_LIGHT_TIMING);
  readonly entryOptions = availableDriveEntries();
  readonly streets = TRANSVERSAL_STREETS;
  readonly cameraModeLabels = CAMERA_MODE_LABELS;
  readonly lightColorLabels: Record<LightColor, string> = { red: 'Rojo', yellow: 'Amarillo', green: 'Verde' };

  readonly phase = signal<DrivePhase>('setup');
  readonly paused = signal(false);
  readonly selectedEntryIndex = signal(0);
  readonly timeScale = signal(1);
  readonly startCycleSecond = signal(DEFAULT_START_CYCLE_SECOND);
  readonly cameraMode = signal<CameraMode>('chase');
  readonly cruiseOn = signal(false);
  readonly autopilotOn = signal(false);
  readonly hud = signal<DriveHud | null>(null);
  readonly eventMessage = signal<DriveEvent | null>(null);
  /** Con tránsito (autos NPC) o con la ruta vacía. */
  readonly trafficChoice = signal<TrafficChoice>('peak');
  readonly trafficOn = computed(() => this.trafficChoice() !== 'none');
  /** Estándar o HD; se elige en la pantalla de inicio. */
  readonly graphicsMode = signal<GraphicsMode>(loadGraphicsMode());
  /** El HD no llegó al piso de cuadros por segundo en el nivel más liviano: se sugiere el estándar. */
  readonly hdTooSlow = signal(false);
  /** Con `?fps` en la dirección se muestra "<fps> fps · nivel <n>" para medir en un celular. */
  readonly showFps = new URLSearchParams(location.search).has('fps');
  readonly fpsLabel = signal('');
  /** Cómo le fue al apurado comparado con el personaje principal; se completa al llegar. */
  readonly speederResult = signal<SpeederResult | undefined>(undefined);
  /** Cuánto habría tardado el piloto automático, con la ruta vacía, desde el mismo segundo del ciclo; se calcula al llegar. */
  readonly autopilotTripS = signal<number | undefined>(undefined);
  /** Calle por la que se terminó el viaje, si se dobló; se completa al llegar. */
  readonly arrivedAtStreet = signal<string | undefined>(undefined);
  /** Último cambio de color del semáforo al que se está llegando (dispara el aviso grande). */
  readonly nextLightChange = signal<NextLightChange | null>(null);

  readonly selectedEntryLabel = computed(() => this.entryOptions[this.selectedEntryIndex()].label);
  readonly selectedDirection = computed(() => this.entryOptions[this.selectedEntryIndex()].entry.direction);
  /** Semáforos del sentido elegido, para el minimapa (posición en %). */
  readonly minimapLights = computed(() => {
    const direction = this.selectedDirection();
    return TRANSVERSAL_STREETS.map((street, i) => ({ name: street.name, percent: minimapPercent(mainStopLineX(i, direction)) }));
  });

  private scene?: CorridorScene;
  private route: DriveRoute = buildDriveRoute(this.entryOptions[0].entry);
  /** Recorrido del último cambio de carril; mientras sea el actual y `vehicle.s` no llegue a su largo, el cambio sigue. */
  private laneChangeRoute: DriveRoute | undefined;
  /** Líneas de frenado ya cruzadas en este viaje (de recorridos anteriores); se vacía al reiniciar. */
  private readonly passedControls = new Set<string>();
  private vehicle: VehicleState = initialVehicleState();
  private simulationTimeS = 0;
  private corridor: CorridorLightState = corridorLightState(0, DEFAULT_LIGHT_TIMING);
  private readonly input: DriverInput = { accelerate: false, brake: false, cruise: false, autopilot: false };
  private animationFrameId: number | null = null;
  private lastFrameMs = 0;
  private lastHudMs = 0;
  private lastFpsLabelMs = 0;
  private snapCamera = true;
  /** Hay que dibujar aunque la simulación esté quieta (cambió la cámara, el tamaño, el recorrido...). */
  private needsRedraw = true;
  private drewLastFrame = false;
  private eventTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private nextLightChangeTimeoutId: ReturnType<typeof setTimeout> | null = null;
  /** Semáforo al que se llegaba en el cuadro anterior y su color, para detectar el cambio. */
  private watchedNextLight: { controlS: number; color: LightColor } | null = null;
  private nextLightChangeSerial = 0;
  private resizeObserver?: ResizeObserver;
  private traffic: TrafficSimulation | null = null;
  private smoothedTrafficFlowPerHour: number | null = null;

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.scene = new CorridorScene(this.sceneCanvas().nativeElement, this.graphicsMode());
      this.scene.onHdTooSlow = () => {
        this.zone.run(() => this.hdTooSlow.set(true));
      };
      this.resizeObserver = new ResizeObserver(() => this.resizeScene());
      this.resizeObserver.observe(this.sceneHost().nativeElement);
      this.resizeScene();
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      this.resetDrive();
      this.animationFrameId = requestAnimationFrame(this.renderFrame);
    });
  }

  ngOnDestroy(): void {
    if (this.animationFrameId !== null) cancelAnimationFrame(this.animationFrameId);
    if (this.eventTimeoutId !== null) clearTimeout(this.eventTimeoutId);
    if (this.nextLightChangeTimeoutId !== null) clearTimeout(this.nextLightChangeTimeoutId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.resizeObserver?.disconnect();
    this.scene?.dispose();
  }

  // ---------- Controles de la pantalla de inicio ----------

  selectEntry(index: number): void {
    if (index === this.selectedEntryIndex()) return;
    this.selectedEntryIndex.set(index);
    this.resetDrive();
  }

  setTimeScale(value: string): void {
    this.timeScale.set(Number(value));
  }

  /** Pasa a la siguiente velocidad del tiempo (x1, x2, x4 y vuelve a x1); sirve también mientras se maneja. */
  cycleTimeScale(): void {
    const scales = [1, 2, 4];
    this.timeScale.set(scales[(scales.indexOf(this.timeScale()) + 1) % scales.length]);
  }

  /** Nafta de más del auto del usuario por frenar y arrancar, en litros y pesos. */
  fuelText(vehicle: VehicleState): string {
    return this.fuelTextFor(extraFuelLiters(vehicle));
  }

  fuelTextFor(liters: number): string {
    return `${liters.toLocaleString('es-AR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} L (≈ ${this.pesosText(liters)})`;
  }

  pesosText(liters: number): string {
    const pesos = Math.round((liters * FUEL_ESTIMATE.pricePerLiterArs) / 10) * 10;
    return `$${pesos.toLocaleString('es-AR')}`;
  }

  /** Velocidad máxima y promedio del viaje, en km/h. */
  tripSpeedsKmh(vehicle: VehicleState): { max: number; avg: number } {
    return { max: vehicle.maxSpeedMps * 3.6, avg: vehicle.tripTimeS > 0 ? (vehicle.distanceM / vehicle.tripTimeS) * 3.6 : 0 };
  }

  /**
   * Manejó apurado: pasó bastante la velocidad de la onda verde, chocó o pasó en rojo.
   * Entonces se le muestra que con el piloto llega casi igual.
   */
  droveHurried(vehicle: VehicleState): boolean {
    return vehicle.maxSpeedMps * 3.6 > this.lightTiming.greenWaveSpeedKmh + HURRIED_MARGIN_KMH || vehicle.crashes > 0 || vehicle.redRuns > 0;
  }

  /**
   * Tiempo del piloto automático en el mismo recorrido, sin tránsito y arrancando en el
   * mismo segundo del ciclo que este viaje.
   */
  private computeAutopilotTripS(): number | undefined {
    const route = buildDriveRoute(this.entryOptions[this.selectedEntryIndex()].entry);
    const input: DriverInput = { accelerate: false, brake: false, cruise: false, autopilot: true };
    const dtS = 1 / 30;
    let state = initialVehicleState();
    let timeS = this.startCycleSecond();
    for (let i = 0; i < 30 * 1800; i++) {
      timeS += dtS;
      const result = stepVehicle(state, input, route, corridorLightState(timeS, this.lightTiming), dtS, this.waveSpeedMps);
      state = result.state;
      if (result.finished) return state.tripTimeS;
    }
    return undefined;
  }

  setTrafficChoice(value: string): void {
    this.trafficChoice.set(value === 'light' || value === 'none' ? value : 'peak');
    this.resetDrive();
  }

  /** Equipo que parece de gama baja (celular con pocos núcleos o poca memoria); se mira cada vez, no se guarda. */
  hdMayBeSlowOnDevice(): boolean {
    return isProbablyLowEnd();
  }

  setGraphicsMode(value: string): void {
    const mode: GraphicsMode = value === 'hd' ? 'hd' : 'standard';
    this.graphicsMode.set(mode);
    if (mode === 'standard') this.hdTooSlow.set(false);
    this.scene?.setGraphicsMode(mode);
    try {
      window.localStorage.setItem(GRAPHICS_MODE_STORAGE_KEY, mode);
    } catch {
      // Sin almacenamiento: vale para esta visita.
    }
  }

  setStartCycleSecond(value: string): void {
    const second = Number(value);
    if (Number.isFinite(second) && second >= 0) {
      this.startCycleSecond.set(second % this.cycleLength);
      this.resetDrive();
    }
  }

  randomizeStartCycleSecond(): void {
    const minSecond = RANDOM_START_MIN_CYCLE_SECOND;
    this.startCycleSecond.set(Math.round(minSecond + Math.random() * (this.cycleLength - minSecond)));
    this.resetDrive();
  }

  startDrive(): void {
    this.scene?.setTimeOfDay(currentHour());
    this.resetDrive();
    // Se arranca con el piloto automático; el conductor lo apaga con P si quiere manejar.
    this.autopilotOn.set(true);
    this.cruiseOn.set(false);
    this.syncAssistInput();
    this.phase.set('driving');
    this.paused.set(false);
  }

  backToSetup(): void {
    this.phase.set('setup');
    this.resetDrive();
  }

  // ---------- Controles mientras se maneja ----------

  togglePause(): void {
    if (this.phase() === 'driving') this.paused.update((paused) => !paused);
    this.needsRedraw = true;
  }

  toggleCruise(): void {
    this.cruiseOn.update((on) => !on);
    if (this.cruiseOn()) this.autopilotOn.set(false);
    this.syncAssistInput();
  }

  toggleAutopilot(): void {
    this.autopilotOn.update((on) => !on);
    if (this.autopilotOn()) this.cruiseOn.set(false);
    this.syncAssistInput();
  }

  cycleCameraMode(): void {
    const next = CAMERA_MODES[(CAMERA_MODES.indexOf(this.cameraMode()) + 1) % CAMERA_MODES.length];
    this.cameraMode.set(next);
    this.snapCamera = true;
    this.needsRedraw = true;
  }

  setPedal(pedal: 'accelerate' | 'brake', pressed: boolean): void {
    this.input[pedal] = pressed;
  }

  /** Pasa al carril de la izquierda o de la derecha, si hay lugar; si no, avisa por qué. */
  changeLane(toward: CorridorLane): void {
    if (this.phase() !== 'driving' || this.paused() || !this.traffic) return;
    // Mientras dura un cambio, apretar de nuevo no hace nada: no lo reinicia.
    if (this.laneChangeRoute === this.route && this.vehicle.s < PROTAGONIST_LANE_CHANGE_M) return;
    if (this.route.turnInto) {
      this.showEvent(this.turnStarted() ? 'Estás doblando' : 'Sacá el giro (E) para cambiar de carril');
      return;
    }
    const change = this.traffic.protagonistLaneChange(this.protagonistView(), toward);
    if ('blocked' in change) {
      this.showEvent(change.blocked);
      return;
    }
    this.laneChangeRoute = this.replaceRoute(change.route);
  }

  /**
   * Cambia el recorrido en plena marcha: el auto sigue desde el principio del
   * nuevo (`s` = 0) y las líneas de frenado ya cruzadas en el viaje no vuelven.
   */
  private replaceRoute(next: DriveRoute): DriveRoute {
    for (const key of passedControlKeys(this.route, this.vehicle.s)) this.passedControls.add(key);
    this.route = withoutPassedControls(next, this.passedControls);
    this.vehicle = { ...this.vehicle, s: 0 };
    this.needsRedraw = true;
    return this.route;
  }

  /**
   * Pone el giro a la derecha para doblar en la próxima esquina, o lo saca si
   * ya estaba puesto y la curva todavía no empezó.
   */
  toggleRightTurn(): void {
    if (this.phase() !== 'driving' || this.paused()) return;

    const turn = this.route.turnInto;
    if (turn) {
      if (this.turnStarted()) return;
      const sample = this.route.sampleAt(this.vehicle.s);
      this.replaceRoute(buildCorridorLaneRoute(this.route.entry.direction, 'right', sample.x));
      this.showEvent('Sacaste el giro', 'good');
      return;
    }

    if (this.laneChangeRoute === this.route && this.vehicle.s < PROTAGONIST_LANE_CHANGE_M) {
      this.showEvent('Esperá a terminar el cambio de carril');
      return;
    }
    const plan = planRightTurn(this.route, this.vehicle.s);
    if ('blocked' in plan) {
      this.showEvent(plan.blocked);
      return;
    }
    this.replaceRoute(plan.route);
    this.showEvent(`Doblás en ${TRANSVERSAL_STREETS[plan.streetIndex].name}`, 'good');
  }

  /** El recorrido actual dobla y el auto ya llegó a la curva. */
  private turnStarted(): boolean {
    const curve = this.route.speedLimits[0];
    return this.route.turnInto !== undefined && curve !== undefined && this.vehicle.s >= curve.startS;
  }

  // ---------- Bucle de simulación y dibujo ----------

  private resetDrive(): void {
    this.route = buildDriveRoute(this.entryOptions[this.selectedEntryIndex()].entry);
    this.passedControls.clear();
    this.vehicle = initialVehicleState();
    this.simulationTimeS = this.startCycleSecond();
    this.corridor = corridorLightState(this.simulationTimeS, this.lightTiming);
    const trafficChoice = this.trafficChoice();
    this.traffic = new TrafficSimulation(trafficChoice === 'none' ? 'empty' : trafficChoice);
    this.traffic?.populate(this.protagonistView(), this.corridor);
    this.smoothedTrafficFlowPerHour = this.traffic?.flowPerHour(this.protagonistView()) ?? null;
    this.speederResult.set(undefined);
    this.autopilotTripS.set(undefined);
    this.arrivedAtStreet.set(undefined);
    this.input.accelerate = false;
    this.input.brake = false;
    this.snapCamera = true;
    this.needsRedraw = true;
    this.lastHudMs = 0;
    this.watchedNextLight = null;
    this.nextLightChange.set(null);
  }

  private protagonistView(): ProtagonistView {
    return { route: this.route, state: this.vehicle };
  }

  private syncAssistInput(): void {
    this.input.cruise = this.cruiseOn();
    this.input.autopilot = this.autopilotOn();
  }

  private resizeScene(): void {
    const host = this.sceneHost().nativeElement;
    this.scene?.resize(host.clientWidth, host.clientHeight);
    this.needsRedraw = true;
  }

  private readonly renderFrame = (nowMs: number): void => {
    const rawDtS = this.lastFrameMs ? Math.max((nowMs - this.lastFrameMs) / 1000, 0) : 0;
    const dtS = Math.min(rawDtS, 0.1);
    this.lastFrameMs = nowMs;

    // En pausa, en la pantalla de inicio o al terminar no cambia nada: se deja de dibujar para ahorrar batería.
    // (Se mide antes de simular: el cuadro en que se llega al final se dibuja igual.)
    const active = this.phase() === 'driving' && !this.paused();
    if (active) {
      // Pasos chicos para que la física no dependa de los cuadros por segundo.
      let remaining = dtS * this.timeScale();
      while (remaining > 1e-6) {
        const step = Math.min(remaining, 1 / 60);
        remaining -= step;
        this.simulationTimeS += step;
        this.corridor = corridorLightState(this.simulationTimeS, this.lightTiming);
        const leader = this.traffic?.leaderForProtagonist(this.protagonistView());
        const result = stepVehicle(this.vehicle, this.input, this.route, this.corridor, step, this.waveSpeedMps, leader);
        this.vehicle = result.state;
        if (result.redRunAt) {
          this.showEvent(`Pasaste en rojo en ${TRANSVERSAL_STREETS[result.redRunAt.streetIndex].name}`);
        }
        if (result.crashed) this.showEvent('Chocaste al auto de adelante');
        if (result.finished) {
          const turn = this.route.turnInto;
          this.arrivedAtStreet.set(turn ? TRANSVERSAL_STREETS[turn.streetIndex].name : undefined);
          // Las comparaciones con el apurado y el piloto son por la ruta entera: si se dobló, no van.
          this.speederResult.set(turn ? undefined : this.traffic?.speederResult(this.simulationTimeS));
          this.autopilotTripS.set(!turn && this.droveHurried(this.vehicle) ? this.computeAutopilotTripS() : undefined);
          this.phase.set('finished');
          break;
        }
        const trafficEvents = this.traffic?.step(step, this.protagonistView(), this.corridor, this.simulationTimeS);
        if (trafficEvents?.caughtSpeederAt) this.showEvent(`Alcanzaste al apurado en ${trafficEvents.caughtSpeederAt}`, 'good');
        this.smoothTrafficFlow(step);
      }
      this.detectNextLightChange();
    }

    if (this.scene && (active || this.needsRedraw)) {
      this.needsRedraw = false;
      this.scene.updateLights(this.corridor);
      this.scene.updateTraffic(this.traffic?.poses() ?? []);
      this.scene.updateCar(this.route.sampleAt(this.vehicle.s), this.cameraMode(), this.snapCamera, dtS);
      this.snapCamera = false;
      this.scene.render(this.drewLastFrame ? rawDtS : null);
      this.drewLastFrame = true;
    } else {
      this.drewLastFrame = false;
    }

    if (nowMs - this.lastHudMs >= HUD_REFRESH_MS) {
      this.lastHudMs = nowMs;
      this.hud.set(this.buildHud());
    }

    if (this.showFps && this.scene && nowMs - this.lastFpsLabelMs >= 500) {
      this.lastFpsLabelMs = nowMs;
      const { fps, level } = this.scene.qualityStats();
      this.fpsLabel.set(`${Math.round(fps)} fps · nivel ${level}`);
    }

    this.animationFrameId = requestAnimationFrame(this.renderFrame);
  };

  /** Promedio móvil exponencial del flujo, en tiempo de simulación. */
  private smoothTrafficFlow(dtS: number): void {
    if (!this.traffic || this.smoothedTrafficFlowPerHour === null) return;
    const flow = this.traffic.flowPerHour(this.protagonistView());
    const weight = 1 - Math.exp(-dtS / TRAFFIC_FLOW_SMOOTHING_S);
    this.smoothedTrafficFlowPerHour += (flow - this.smoothedTrafficFlowPerHour) * weight;
  }

  private buildHud(): DriveHud {
    const vehicle = this.vehicle;
    const position = this.route.sampleAt(vehicle.s);
    const direction = this.route.entry.direction;
    const corridor = this.corridor;

    let nextLight: DriveHud['nextLight'];
    const control = nextControlAhead(this.route, vehicle.s);
    if (control) {
      const distanceM = control.s - vehicle.s;
      const color = controlLightColor(control, corridor);
      const countdownS =
        control.light.kind === 'main'
          ? mainLightCountdownS((control.light.direction === 'north' ? corridor.north : corridor.south)[control.streetIndex])
          : corridor.transversalCountdown[control.streetIndex];
      const colorAt = (secondsAhead: number) =>
        controlLightColor(control, corridorLightState(this.simulationTimeS + secondsAhead, this.lightTiming));
      nextLight = {
        streetName: TRANSVERSAL_STREETS[control.streetIndex].name,
        isTransversal: control.light.kind === 'transversal',
        distanceM,
        color,
        // Igual que la pantalla del semáforo: segundos enteros hacia arriba.
        countdownS: countdownS === undefined ? undefined : Math.ceil(countdownS),
        colorOnArrivalAtWaveSpeed: colorAt(distanceM / this.waveSpeedMps),
        colorOnArrivalAtCurrentSpeed: vehicle.speedMps > 2 ? colorAt(distanceM / vehicle.speedMps) : undefined,
      };
    }

    const minimapColors = (direction === 'north' ? corridor.north : corridor.south).map((phase) => phase.state);

    return {
      speedKmh: vehicle.speedMps * 3.6,
      clockS: this.simulationTimeS,
      cycleSecond: this.simulationTimeS % this.cycleLength,
      distanceLeftM: this.route.length - vehicle.s,
      nextLight,
      minimapCarPercent: minimapPercent(position.x),
      minimapColors,
      vehicle,
      trafficFlowPerHour: this.roundedTrafficFlowPerHour(),
      turnStreetName:
        this.route.turnInto && !this.turnStarted() ? TRANSVERSAL_STREETS[this.route.turnInto.streetIndex].name : undefined,
    };
  }

  /** El flujo redondeado a decenas, para que el número no tiemble. */
  private roundedTrafficFlowPerHour(): number | undefined {
    const flow = this.smoothedTrafficFlowPerHour;
    return flow === null ? undefined : Math.round(flow / 10) * 10;
  }

  /** Avisa cuando el semáforo al que se está llegando cambia de color. */
  private detectNextLightChange(): void {
    const control = nextControlAhead(this.route, this.vehicle.s);
    if (!control) {
      this.watchedNextLight = null;
      return;
    }
    const color = controlLightColor(control, this.corridor);
    const previous = this.watchedNextLight;
    this.watchedNextLight = { controlS: control.s, color };
    if (!previous || previous.controlS !== control.s || previous.color === color) return;

    this.nextLightChange.set({
      color,
      streetName: TRANSVERSAL_STREETS[control.streetIndex].name,
      serial: ++this.nextLightChangeSerial,
    });
    if (this.nextLightChangeTimeoutId !== null) clearTimeout(this.nextLightChangeTimeoutId);
    this.nextLightChangeTimeoutId = setTimeout(() => this.nextLightChange.set(null), NEXT_LIGHT_CHANGE_VISIBLE_MS);
  }

  private showEvent(text: string, tone: DriveEvent['tone'] = 'bad'): void {
    this.eventMessage.set({ text, tone });
    if (this.eventTimeoutId !== null) clearTimeout(this.eventTimeoutId);
    this.eventTimeoutId = setTimeout(() => this.eventMessage.set(null), 3000);
  }

  // ---------- Teclado ----------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    if (this.phase() !== 'driving') {
      if (event.key === 'Enter' && this.phase() === 'setup') this.startDrive();
      return;
    }

    switch (event.key.toLowerCase()) {
      case 'arrowup':
      case 'w':
        this.input.accelerate = true;
        break;
      case 'arrowdown':
      case 's':
      case ' ':
        this.input.brake = true;
        break;
      case 'arrowleft':
      case 'a':
        if (!event.repeat) this.changeLane('left');
        break;
      case 'arrowright':
      case 'd':
        if (!event.repeat) this.changeLane('right');
        break;
      case 'e':
        if (!event.repeat) this.toggleRightTurn();
        break;
      case 'q':
        if (!event.repeat) this.showEvent('Por ahora sólo se puede doblar a la derecha (E)');
        break;
      case 'c':
        if (!event.repeat) this.toggleCruise();
        break;
      case 'p':
        if (!event.repeat) this.toggleAutopilot();
        break;
      case 'v':
        if (!event.repeat) this.cycleCameraMode();
        break;
      case 't':
        if (!event.repeat) this.cycleTimeScale();
        break;
      case 'escape':
        if (!event.repeat) this.togglePause();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    switch (event.key.toLowerCase()) {
      case 'arrowup':
      case 'w':
        this.input.accelerate = false;
        break;
      case 'arrowdown':
      case 's':
      case ' ':
        this.input.brake = false;
        break;
    }
  };
}
