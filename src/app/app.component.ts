import {
  Component,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
  isActive,
} from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faBars,
  faBriefcase,
  faChevronDown,
  faCircleInfo,
  faDisplay,
  faEnvelope,
  faHouse,
  faLayerGroup,
  faMagnifyingGlass,
  faMoon,
  faSun,
  faXmark,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { EmbeddedService } from './core/services/embedded.service';
import { LocaleService } from './core/services/locale.service';
import { ThemeMode, ThemeService } from './core/services/theme.service';
import { TOOL_CATEGORIES, TOOLS, ToolCategory } from './core/tools/tool-registry';
import { CommandPaletteComponent } from './shared/ui/command-palette/command-palette.component';

interface NavItem {
  path: string;
  labelKey: string;
  icon: IconDefinition;
}

interface ThemeOption {
  mode: ThemeMode;
  labelKey: string;
  icon: IconDefinition;
}

interface ToolGroup {
  id: ToolCategory;
  labelKey: string;
  icon: IconDefinition;
  tools: typeof TOOLS;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    FontAwesomeModule,
    TranslatePipe,
    CommandPaletteComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent {
  protected readonly theme = inject(ThemeService);
  protected readonly locale = inject(LocaleService);
  protected readonly embedded = inject(EmbeddedService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly drawerRef = viewChild<ElementRef<HTMLElement>>('drawer');
  private readonly burgerRef = viewChild<ElementRef<HTMLButtonElement>>('burger');
  private readonly toolsPanelRef = viewChild<ElementRef<HTMLElement>>('toolsPanel');
  private readonly toolsTriggerRef =
    viewChild<ElementRef<HTMLButtonElement>>('toolsTrigger');

  readonly currentYear = new Date().getFullYear();

  /** Header logo: the dark variant is invisible on the dark header. */
  protected readonly headerLogo = computed(() =>
    this.theme.resolved() === 'dark'
      ? '/assets/images/Logo/png/WhiteNoBg.png'
      : '/assets/images/Logo/png/BlackNoBg.png',
  );

  /** Company pages, always visible in the bar. */
  readonly primaryNav: NavItem[] = [
    { path: 'home', labelKey: 'SHELL.NAV_HOME', icon: faHouse },
    { path: 'services', labelKey: 'SHELL.NAV_SERVICES', icon: faBriefcase },
    { path: 'about', labelKey: 'SHELL.NAV_ABOUT', icon: faCircleInfo },
    { path: 'contact', labelKey: 'SHELL.NAV_CONTACT', icon: faEnvelope },
  ];

  /**
   * The twelve free tools live behind one dropdown entry, grouped by
   * category, so the bar never overruns the header controls.
   */
  readonly toolGroups: ToolGroup[] = TOOL_CATEGORIES.map((category) => ({
    id: category.id,
    labelKey: category.labelKey,
    icon: category.icon,
    tools: TOOLS.filter((tool) => tool.category === category.id),
  })).filter((group) => group.tools.length > 0);

  /**
   * Tool paths paired with a reactive active-state signal. Angular 22's
   * standalone `isActive` returns a `Signal<boolean>`, so the signals are
   * built once here and simply read from the template.
   */
  protected readonly toolLinks = linkedSignal(() =>
    TOOLS.map((tool) => ({
      tool,
      active: isActive(tool.path, this.router),
    })),
  );

  protected readonly toolActiveByPath = computed(() => {
    const map = new Map<string, boolean>();
    for (const entry of this.toolLinks()) {
      map.set(entry.tool.path, entry.active());
    }
    return map;
  });

  /** Highlights the "Tools" trigger while any free-tool page is open. */
  protected readonly toolsActive = computed(() =>
    this.toolLinks().some((entry) => entry.active()),
  );

  readonly themeOptions: ThemeOption[] = [
    { mode: 'light', labelKey: 'SHELL.THEME_LIGHT', icon: faSun },
    { mode: 'dark', labelKey: 'SHELL.THEME_DARK', icon: faMoon },
    { mode: 'auto', labelKey: 'SHELL.THEME_AUTO', icon: faDisplay },
  ];

  protected readonly icons = {
    faBars,
    faChevronDown,
    faXmark,
    faMagnifyingGlass,
    faLayerGroup,
  };

  protected readonly toolsOpen = signal(false);
  protected readonly mobileOpen = signal(false);
  protected readonly paletteOpen = signal(false);

  /** Tracks the drawer transition so focus is only moved on a real change. */
  private drawerWasOpen = false;

  constructor() {
    // Lock the page behind the mobile drawer, take the rest of the shell out
    // of the accessibility tree, and move focus in and back out again.
    effect(() => {
      const open = this.mobileOpen();
      const body = this.host.nativeElement.ownerDocument.body;
      body.style.overflow = open ? 'hidden' : '';

      if (open === this.drawerWasOpen) {
        return;
      }
      this.drawerWasOpen = open;

      queueMicrotask(() => {
        if (this.mobileOpen() !== open) {
          return;
        }
        if (open) {
          const first = this.drawerRef()?.nativeElement.querySelector('a, button');
          (first as HTMLElement | null)?.focus();
        } else {
          this.burgerRef()?.nativeElement.focus({ preventScroll: true });
        }
      });
    });
  }

  setTheme(mode: ThemeMode): void {
    this.theme.setMode(mode);
  }

  setLang(lang: 'en' | 'zh'): void {
    this.locale.set(lang);
  }

  toggleTools(): void {
    this.mobileOpen.set(false);
    this.toolsOpen.update((open) => !open);
  }

  closeTools(restoreFocus = false): void {
    if (!this.toolsOpen()) {
      return;
    }
    this.toolsOpen.set(false);
    if (restoreFocus) {
      this.toolsTriggerRef()?.nativeElement.focus({ preventScroll: true });
    }
  }

  /**
   * The trigger and the panel are siblings in the DOM, so the panel cannot
   * use `focusout` reliably; instead focus returning to the trigger is the
   * only case that needs handling.
   */
  onPanelFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next && !this.toolsPanelRef()?.nativeElement.contains(next)) {
      this.closeTools();
    }
  }

  onToolsTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.toolsOpen.set(true);
      queueMicrotask(() => {
        const first = this.toolsPanelRef()?.nativeElement.querySelector('a');
        (first as HTMLElement | null)?.focus();
      });
    }
  }

  toggleMobile(): void {
    this.toolsOpen.set(false);
    this.mobileOpen.update((open) => !open);
  }

  openPalette(): void {
    this.closePanels();
    this.paletteOpen.set(true);
  }

  closePalette(): void {
    this.paletteOpen.set(false);
  }

  /** Any navigation closes whatever panel is open. */
  closePanels(): void {
    this.toolsOpen.set(false);
    this.mobileOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.paletteOpen()) {
      this.closePalette();
      return;
    }
    this.closeTools(true);
    this.closePanels();
  }

  /** Ctrl/⌘ + K opens the palette from anywhere. */
  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (this.paletteOpen()) {
        this.closePalette();
      } else {
        this.openPalette();
      }
      return;
    }

    // `/` jumps to the palette the way it does in most documentation sites,
    // unless the visitor is already typing somewhere.
    if (event.key === '/' && !this.isTypingTarget(event.target)) {
      event.preventDefault();
      this.openPalette();
    }
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    if (!element) {
      return false;
    }
    const tag = element.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      element.isContentEditable
    );
  }
}
