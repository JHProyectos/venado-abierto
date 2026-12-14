import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LightColor } from '../traffic-model/light-timing';

const LIGHT_CHANGE_LABELS: Record<LightColor, string> = { red: 'Rojo', yellow: 'Amarillo', green: 'Verde' };

/** Aviso grande y animado cuando cambia el semáforo al que se está llegando. */
@Component({
  selector: 'app-light-change-banner',
  template: `
    <div [class]="'light-change-banner ' + color()" role="status">
      <span class="light-change-banner-color">{{ labels[color()] }}</span>
      <span class="light-change-banner-street">{{ streetName() }}</span>
    </div>
  `,
  styleUrl: './light-change-banner.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LightChangeBannerComponent {
  readonly color = input.required<LightColor>();
  readonly streetName = input.required<string>();
  readonly labels = LIGHT_CHANGE_LABELS;
}
