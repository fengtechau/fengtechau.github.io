import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRight,
  faBriefcase,
  faCircleInfo,
  faEnvelope,
  faHouse,
  faLayerGroup,
  faMagnifyingGlass,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { TOOLS } from '../../../core/tools/tool-registry';

interface CommandItem {
  readonly id: string;
  readonly label: string;
  readonly group: 'pages' | 'tools';
  readonly path: string;
  readonly icon: IconDefinition;
  readonly keywords: string;
}

interface CommandPage {
  readonly id: string;
  readonly path: string;
  readonly labelKey: string;
  readonly icon: IconDefinition;
  readonly keywords: string;
}

const PAGES: readonly CommandPage[] = [
  {
    id: 'home',
    path: '/home',
    labelKey: 'SHELL.NAV_HOME',
    icon: faHouse,
    keywords: 'home start landing',
  },
  {
    id: 'services',
    path: '/services',
    labelKey: 'SHELL.NAV_SERVICES',
    icon: faBriefcase,
    keywords: 'services work offerings web ai database cloud repair support',
  },
  {
    id: 'about',
    path: '/about',
    labelKey: 'SHELL.NAV_ABOUT',
    icon: faCircleInfo,
    keywords: 'about us company story faq',
  },
  {
    id: 'contact',
    path: '/contact',
    labelKey: 'SHELL.NAV_CONTACT',
    icon: faEnvelope,
    keywords: 'contact email phone call quote enquiry',
  },
  {
    id: 'tools',
    path: '/tools',
    labelKey: 'SHELL.NAV_ALL_TOOLS',
    icon: faLayerGroup,
    keywords: 'tools index all free utilities',
  },
];

/**
 * Keyboard-first jump menu for the whole site (Ctrl/⌘ + K).
 *
 * Built on a native `<dialog>` opened with `showModal()`, which supplies the
 * focus trap, `Escape` handling, page `inert`-ing and focus restore without
 * any hand-written key handling.
 */
@Component({
  selector: 'app-command-palette',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe],
  templateUrl: './command-palette.component.html',
  styleUrl: './command-palette.component.scss',
})
export class CommandPaletteComponent {
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  private readonly dialogRef =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly inputRef = viewChild<ElementRef<HTMLInputElement>>('search');

  readonly open = input(false);
  readonly closed = output<void>();

  protected readonly icons = {
    faMagnifyingGlass,
    faArrowRight,
  };

  readonly query = signal('');
  readonly activeIndex = signal(0);

  private readonly items = computed<CommandItem[]>(() => {
    // Read the language signal so the index is rebuilt on a language switch.
    this.translate.currentLang();

    const pages: CommandItem[] = PAGES.map((page) => ({
      id: `page:${page.id}`,
      label: this.translate.instant(page.labelKey) as string,
      group: 'pages' as const,
      path: page.path,
      icon: page.icon,
      keywords: page.keywords,
    }));

    const tools: CommandItem[] = TOOLS.map((tool) => ({
      id: `tool:${tool.id}`,
      label: this.translate.instant(tool.labelKey) as string,
      group: 'tools' as const,
      path: tool.path,
      icon: tool.icon,
      keywords: `${tool.id} ${tool.keywords}`,
    }));

    return [...pages, ...tools];
  });

  readonly results = computed(() => {
    const terms = this.query().trim().toLowerCase().split(/\s+/).filter(Boolean);

    return this.items()
      .filter((item) =>
        terms.every((term) =>
          `${item.label} ${item.keywords}`.toLowerCase().includes(term),
        ),
      )
      .slice(0, 12);
  });

  protected readonly pageResults = computed(() =>
    this.results().filter((item) => item.group === 'pages'),
  );
  protected readonly toolResults = computed(() =>
    this.results().filter((item) => item.group === 'tools'),
  );

  constructor() {
    effect(() => {
      const dialog = this.dialogRef().nativeElement;
      if (this.open()) {
        if (!dialog.open) {
          dialog.showModal();
        }
        this.query.set('');
        this.activeIndex.set(0);
        // The element only exists once the dialog has been shown.
        queueMicrotask(() => this.inputRef()?.nativeElement.focus());
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  /** Index of an item within the flat result list, for arrow navigation. */
  indexOf(item: CommandItem): number {
    return this.results().indexOf(item);
  }

  onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.activeIndex.set(0);
  }

  onKeydown(event: KeyboardEvent): void {
    const count = this.results().length;
    if (count === 0) {
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.activeIndex.update((i) => (i + 1) % count);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.activeIndex.update((i) => (i - 1 + count) % count);
        break;
      case 'Home':
        event.preventDefault();
        this.activeIndex.set(0);
        break;
      case 'End':
        event.preventDefault();
        this.activeIndex.set(count - 1);
        break;
      case 'Enter': {
        event.preventDefault();
        const item = this.results()[this.activeIndex()];
        if (item) {
          this.go(item);
        }
        break;
      }
      default:
        break;
    }
  }

  go(item: CommandItem): void {
    // Close first, so the dialog is out of the top layer before the router
    // starts its view transition — otherwise the palette would be captured
    // in the outgoing snapshot.
    const dialog = this.dialogRef().nativeElement;
    if (dialog.open) {
      dialog.close();
    }
    this.closed.emit();
    void this.router.navigateByUrl(item.path);
  }

  /** A click on the dialog element itself means the backdrop was clicked. */
  onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialogRef().nativeElement) {
      this.closed.emit();
    }
  }

  onCancel(event: Event): void {
    event.preventDefault();
    this.closed.emit();
  }

  /** Fired for every close path, including Escape and the backdrop. */
  onNativeClose(): void {
    if (this.open()) {
      this.closed.emit();
    }
  }
}
