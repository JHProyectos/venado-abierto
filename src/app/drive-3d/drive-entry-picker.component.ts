import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';
import { CORRIDOR_LENGTH_M, TRANSVERSAL_STREETS } from '../traffic-model/corridor';
import { DriveEntry } from './drive-route';

export interface DriveEntryOption {
  entry: DriveEntry;
  label: string;
}

/** Una forma de entrar desde el lugar elegido en el mapa, lista para mostrar como botón. */
interface EntryPickerChoice {
  index: number;
  towards: string;
  /** El auto sale hacia la derecha del mapa (Leoncio de la Barrera) o hacia la izquierda (Chile). */
  goesRight: boolean;
}

/** Grupo de botones: "Venís por la ruta", "Venís por Mitre del lado norte"… */
interface EntryPickerGroup {
  title: string;
  choices: EntryPickerChoice[];
}

/** Ancho del mapa en unidades del SVG y margen a cada lado. */
const ENTRY_MAP_WIDTH = 560;
const ENTRY_MAP_MARGIN = 26;

/**
 * Mapa tocable para elegir por dónde se entra: la ruta va de Chile (izquierda) a
 * Leoncio de la Barrera (derecha), con el lado norte arriba. Se toca o se arrastra
 * sobre la ruta para elegir la calle y después se elige el sentido con botones.
 */
@Component({
  selector: 'app-drive-entry-picker',
  templateUrl: './drive-entry-picker.component.html',
  styleUrl: './drive-entry-picker.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DriveEntryPickerComponent {
  readonly entries = input.required<DriveEntryOption[]>();
  readonly selectedIndex = input.required<number>();
  readonly entrySelected = output<number>();

  readonly streets = TRANSVERSAL_STREETS;
  readonly mapWidth = ENTRY_MAP_WIDTH;
  readonly firstStreetName = TRANSVERSAL_STREETS[0].name;
  readonly lastStreetName = TRANSVERSAL_STREETS[TRANSVERSAL_STREETS.length - 1].name;

  /** Calle elegida en el mapa; sigue a la entrada elegida cuando cambia desde afuera. */
  readonly selectedStreetIndex = linkedSignal(() => this.streetIndexOfEntry(this.entries()[this.selectedIndex()].entry));

  readonly streetMarks = TRANSVERSAL_STREETS.map((street, index) => ({
    index,
    name: street.name,
    x: ENTRY_MAP_MARGIN + (street.distance.north / CORRIDOR_LENGTH_M) * (ENTRY_MAP_WIDTH - 2 * ENTRY_MAP_MARGIN),
    hasNorthSide: !!street.lights.north,
    hasSouthSide: !!street.lights.south,
  }));

  readonly selectedStreetName = computed(() => TRANSVERSAL_STREETS[this.selectedStreetIndex()].name);
  readonly selectedMark = computed(() => this.streetMarks[this.selectedStreetIndex()]);

  readonly groups = computed<EntryPickerGroup[]>(() => {
    const streetIndex = this.selectedStreetIndex();
    const street = TRANSVERSAL_STREETS[streetIndex];
    const groups: EntryPickerGroup[] = [];
    const choiceFor = (index: number, entry: DriveEntry): EntryPickerChoice => ({
      index,
      goesRight: entry.direction === 'north',
      towards: entry.direction === 'north' ? this.lastStreetName : this.firstStreetName,
    });
    this.entries().forEach(({ entry }, index) => {
      if (entry.kind === 'corridor') {
        const isHere = (entry.direction === 'north' && streetIndex === 0) ||
          (entry.direction === 'south' && streetIndex === TRANSVERSAL_STREETS.length - 1);
        if (isHere) groups.push({ title: 'Venís por la Ruta 8', choices: [choiceFor(index, entry)] });
        return;
      }
      if (entry.streetIndex !== streetIndex) return;
      const title = `Venís por ${street.name} del lado ${entry.side === 'north' ? 'norte' : 'sur'}`;
      let group = groups.find((existing) => existing.title === title);
      if (!group) {
        group = { title, choices: [] };
        groups.push(group);
      }
      group.choices.push(choiceFor(index, entry));
    });
    for (const group of groups) group.choices.sort((a, b) => Number(a.goesRight) - Number(b.goesRight));
    return groups;
  });

  /** Toca o arrastra sobre el mapa: elige la calle más cercana al dedo. */
  pickStreetAt(event: PointerEvent, mapElement: Element): void {
    if (event.type === 'pointermove' && event.buttons === 0) return;
    if (event.type === 'pointerdown') mapElement.setPointerCapture(event.pointerId);
    const box = mapElement.getBoundingClientRect();
    const mapX = ((event.clientX - box.left) / box.width) * ENTRY_MAP_WIDTH;
    let nearest = this.streetMarks[0];
    for (const mark of this.streetMarks) {
      if (Math.abs(mark.x - mapX) < Math.abs(nearest.x - mapX)) nearest = mark;
    }
    this.selectStreet(nearest.index);
  }

  stepStreet(step: number): void {
    const next = Math.min(Math.max(this.selectedStreetIndex() + step, 0), TRANSVERSAL_STREETS.length - 1);
    this.selectStreet(next);
  }

  chooseEntry(index: number): void {
    this.entrySelected.emit(index);
  }

  /** Cambia de calle y, si la entrada actual no es de esa calle, elige la primera que haya. */
  private selectStreet(streetIndex: number): void {
    if (streetIndex === this.selectedStreetIndex()) return;
    this.selectedStreetIndex.set(streetIndex);
    const firstChoice = this.groups()[0]?.choices[0];
    if (firstChoice) this.entrySelected.emit(firstChoice.index);
  }

  private streetIndexOfEntry(entry: DriveEntry): number {
    if (entry.kind === 'transversal') return entry.streetIndex;
    return entry.direction === 'north' ? 0 : TRANSVERSAL_STREETS.length - 1;
  }
}
