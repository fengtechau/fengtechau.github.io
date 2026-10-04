import { Component, effect, ElementRef, input, output, viewChild } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Accessible modal built on the native `<dialog>` element.
 *
 * Using the platform dialog means focus trapping, an `inert` background,
 * Escape handling and focus restore on close all come from the browser
 * rather than from hand-rolled listeners, and the dialog is painted in the
 * top layer so no `z-index` guess is needed.
 *
 * Usage:
 * ```html
 * <app-modal [open]="openSignal()" title="Save pattern" (closed)="openSignal.set(false)">
 *   ...content...
 * </app-modal>
 * ```
 */
@Component({
  selector: 'app-modal',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe],
  templateUrl: './modal.component.html',
  styleUrl: './modal.component.scss',
})
export class ModalComponent {
  readonly open = input(false);
  readonly title = input('');

  /** Emitted when the user requests closing (backdrop, ✕ or Escape). */
  readonly closed = output<void>();

  protected readonly icons = { faXmark };

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    // Mirrors the `open` input onto the platform dialog. Reading the query
    // inside the effect keeps it reactive to the view being created.
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (!element) {
        return;
      }

      if (this.open()) {
        if (!element.open) {
          element.showModal();
        }
      } else if (element.open) {
        element.close();
      }
    });

    // A click outside the dialog's box is a backdrop click. Escape and the
    // `close` event are handled by the platform.
    effect((onCleanup) => {
      const element = this.dialog()?.nativeElement;
      if (!element) {
        return;
      }

      const onBackdropClick = (event: MouseEvent): void => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        const outside =
          event.clientX < left ||
          event.clientX > right ||
          event.clientY < top ||
          event.clientY > bottom;
        if (outside) {
          this.closed.emit();
        }
      };

      element.addEventListener('click', onBackdropClick);
      onCleanup(() => element.removeEventListener('click', onBackdropClick));
    });
  }

  /** The platform closes on Escape; the parent still owns the open state. */
  protected onNativeClose(): void {
    if (this.open()) {
      this.closed.emit();
    }
  }
}
