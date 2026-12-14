import { QUALITY_LEVELS, QualityGovernor, initialQualityLevel, qualityStorageKey } from './render-quality';

const STORAGE_KEY = 'ruta8.calidad';
const STORAGE_KEY_HD = 'ruta8.calidad.hd';
/** Cuadros que descarta el governor al empezar o después de cada cambio. */
const WARMUP_FRAMES = 30;
/** Cuadros de una ventana de medición. */
const WINDOW_FRAMES = 90;

function feed(governor: QualityGovernor, frames: number, dtS: number): void {
  for (let i = 0; i < frames; i++) governor.report(dtS);
}

describe('QualityGovernor', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('baja un nivel con cuadros de 30 fps y avisa con onChange', () => {
    const changes: number[] = [];
    const governor = new QualityGovernor(0, STORAGE_KEY, (level) => changes.push(level));
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 30);
    expect(governor.level).toBe(1);
    expect(changes).toEqual([1]);
  });

  it('no baja con cuadros de 60 fps', () => {
    const governor = new QualityGovernor(1, STORAGE_KEY, () => undefined);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 60);
    expect(governor.level).toBe(1);
  });

  it('sube un nivel después de 4 ventanas a 60 fps', () => {
    const governor = new QualityGovernor(2, STORAGE_KEY, () => undefined);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 4, 1 / 60);
    expect(governor.level).toBe(1);
  });

  it('si después de subir vuelve a caer, no vuelve a subir (techo)', () => {
    const governor = new QualityGovernor(2, STORAGE_KEY, () => undefined);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 4, 1 / 60); // sube al 1
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 30); // cae otra vez al 2: el techo queda en 2
    expect(governor.level).toBe(2);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 8, 1 / 60);
    expect(governor.level).toBe(2);
  });

  it('interrupt descarta la ventana en curso', () => {
    const governor = new QualityGovernor(0, STORAGE_KEY, () => undefined);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES - 1, 1 / 30);
    governor.interrupt();
    feed(governor, 1, 1 / 30);
    expect(governor.level).toBe(0);
  });

  it('guarda el nivel nuevo en ruta8.calidad', () => {
    const governor = new QualityGovernor(0, STORAGE_KEY, () => undefined);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 30);
    expect(localStorage.getItem(STORAGE_KEY)).toBe('1');
  });

  it('lastFps es 0 al principio y después los cuadros por segundo de la última ventana', () => {
    const governor = new QualityGovernor(1, STORAGE_KEY, () => undefined);
    expect(governor.lastFps).toBe(0);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 50);
    expect(Math.round(governor.lastFps)).toBe(50);
  });

  it('guarda en la clave que recibió', () => {
    const governor = new QualityGovernor(0, STORAGE_KEY_HD, () => undefined);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 30);
    expect(localStorage.getItem(STORAGE_KEY_HD)).toBe('1');
    expect(localStorage.getItem(STORAGE_KEY)).toBe(null);
  });

  it('switchTo no escribe en localStorage, avisa con onChange y reinicia el techo', () => {
    const changes: number[] = [];
    const governor = new QualityGovernor(2, STORAGE_KEY, (level) => changes.push(level));
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 4, 1 / 60); // sube al 1
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 30); // cae al 2: techo en 2
    localStorage.clear();
    changes.length = 0;
    governor.switchTo(2, STORAGE_KEY_HD);
    expect(changes).toEqual([2]);
    expect(localStorage.length).toBe(0);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 4, 1 / 60); // con el techo reiniciado, vuelve a poder subir
    expect(governor.level).toBe(1);
    expect(localStorage.getItem(STORAGE_KEY_HD)).toBe('1');
  });
});

describe('qualityStorageKey', () => {
  it('estándar usa ruta8.calidad y HD ruta8.calidad.hd', () => {
    expect(qualityStorageKey('standard')).toBe(STORAGE_KEY);
    expect(qualityStorageKey('hd')).toBe(STORAGE_KEY_HD);
  });
});

describe('initialQualityLevel', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('devuelve el nivel guardado si es válido', () => {
    localStorage.setItem(STORAGE_KEY, '2');
    expect(initialQualityLevel()).toBe(2);
  });

  it('ignora un valor guardado fuera de rango', () => {
    localStorage.setItem(STORAGE_KEY, String(QUALITY_LEVELS.length));
    expect([0, 1]).toContain(initialQualityLevel());
  });

  it('HD sin guardado arranca en el nivel del estándar', () => {
    localStorage.setItem(STORAGE_KEY, '2');
    expect(initialQualityLevel('hd')).toBe(2);
  });

  it('HD con su propio guardado usa ese', () => {
    localStorage.setItem(STORAGE_KEY, '2');
    localStorage.setItem(STORAGE_KEY_HD, '1');
    expect(initialQualityLevel('hd')).toBe(1);
  });

  it('estándar no mira la clave del HD', () => {
    localStorage.setItem(STORAGE_KEY_HD, '3');
    expect(initialQualityLevel('standard')).toBe(0);
  });
});

describe('QualityGovernor: piso de cuadros por segundo', () => {
  const LAST_LEVEL = QUALITY_LEVELS.length - 1;
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('en el último nivel, dos ventanas de 20 fps avisan una sola vez', () => {
    let notified = 0;
    const governor = new QualityGovernor(LAST_LEVEL, STORAGE_KEY, () => undefined, () => notified++);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 2, 1 / 20);
    expect(notified).toBe(1);
    feed(governor, WINDOW_FRAMES * 2, 1 / 20);
    expect(notified).toBe(1);
  });

  it('en el nivel 2 primero baja al último y solo después de dos ventanas lentas avisa', () => {
    let notified = 0;
    const governor = new QualityGovernor(LAST_LEVEL - 1, STORAGE_KEY, () => undefined, () => notified++);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 20);
    expect(governor.level).toBe(LAST_LEVEL);
    expect(notified).toBe(0);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 20);
    expect(notified).toBe(0);
    feed(governor, WINDOW_FRAMES, 1 / 20);
    expect(notified).toBe(1);
  });

  it('una ventana de 40 fps en el medio reinicia la cuenta', () => {
    let notified = 0;
    const governor = new QualityGovernor(LAST_LEVEL, STORAGE_KEY, () => undefined, () => notified++);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 20);
    feed(governor, WINDOW_FRAMES, 1 / 40);
    feed(governor, WINDOW_FRAMES, 1 / 20);
    expect(notified).toBe(0);
    feed(governor, WINDOW_FRAMES, 1 / 20);
    expect(notified).toBe(1);
  });

  it('después de switchTo puede volver a avisar', () => {
    let notified = 0;
    const governor = new QualityGovernor(LAST_LEVEL, STORAGE_KEY, () => undefined, () => notified++);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 2, 1 / 20);
    governor.switchTo(LAST_LEVEL, STORAGE_KEY_HD);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES * 2, 1 / 20);
    expect(notified).toBe(2);
  });

  it('antes del último nivel no avisa aunque los cuadros sean lentos', () => {
    let notified = 0;
    const governor = new QualityGovernor(0, STORAGE_KEY, () => undefined, () => notified++);
    feed(governor, WARMUP_FRAMES + WINDOW_FRAMES, 1 / 20);
    expect(governor.level).toBe(1);
    expect(notified).toBe(0);
  });
});
