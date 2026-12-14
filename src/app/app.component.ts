import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Drive3dComponent } from './drive-3d/drive-3d.component';

/**
 * Por ahora el juego es el corredor de la Ruta 8 (heredado del simulador de semáforos).
 * Cuando haya mapa de la ciudad y misiones, esto pasa a ser el menú o el mundo abierto.
 */
@Component({
  selector: 'app-root',
  imports: [Drive3dComponent],
  template: '<app-drive-3d />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {}
