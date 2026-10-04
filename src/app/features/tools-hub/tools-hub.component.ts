import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRight,
  faMagnifyingGlass,
  faXmark,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { SeoService } from '../../core/services/seo.service';
import {
  TOOLS,
  TOOL_CATEGORIES,
  ToolCategory,
  ToolDefinition,
} from '../../core/tools/tool-registry';

type CategoryFilter = ToolCategory | 'all';

interface ToolGroup {
  readonly id: ToolCategory;
  readonly labelKey: string;
  readonly descKey: string;
  readonly tone: string;
  readonly icon: IconDefinition;
  readonly tools: readonly ToolDefinition[];
}

/**
 * The tools index: every free tool, searchable and filterable by category.
 *
 * Grouping is derived from the shared registry rather than hand-maintained,
 * so a new tool appears here (and in the palette and the navigation) as soon
 * as it is registered.
 */
@Component({
  selector: 'app-tools-hub',
  standalone: true,
  imports: [RouterLink, FontAwesomeModule, TranslatePipe],
  templateUrl: './tools-hub.component.html',
  styleUrl: './tools-hub.component.scss',
})
export class ToolsHubComponent implements OnInit {
  private readonly seo = inject(SeoService);
  private readonly translate = inject(TranslateService);

  protected readonly icons = {
    faMagnifyingGlass,
    faXmark,
    faArrowRight,
  };

  readonly query = signal('');
  readonly category = signal<CategoryFilter>('all');

  readonly categories = TOOL_CATEGORIES;

  /**
   * Search index built from the *translated* name and blurb plus the
   * untranslated keywords, rebuilt whenever the language changes because
   * `currentLang` is a signal.
   */
  private readonly index = computed(() => {
    this.translate.currentLang();
    return TOOLS.map((tool) => ({
      tool,
      haystack: [
        this.translate.instant(tool.labelKey) as string,
        this.translate.instant(tool.descKey) as string,
        tool.keywords,
        tool.id,
      ]
        .join(' ')
        .toLowerCase(),
    }));
  });

  readonly results = computed(() => {
    const terms = this.query().trim().toLowerCase().split(/\s+/).filter(Boolean);

    return this.index()
      .filter((entry) => terms.every((term) => entry.haystack.includes(term)))
      .map((entry) => entry.tool);
  });

  readonly groups = computed<ToolGroup[]>(() => {
    const matches = this.results();
    const filter = this.category();
    return TOOL_CATEGORIES.filter(
      (category) => filter === 'all' || category.id === filter,
    )
      .map((category) => ({
        id: category.id,
        labelKey: category.labelKey,
        descKey: category.descKey,
        tone: category.tone,
        icon: category.icon,
        tools: matches.filter((tool) => tool.category === category.id),
      }))
      .filter((group) => group.tools.length > 0);
  });

  readonly resultCount = computed(() => this.results().length);
  readonly searching = computed(
    () => this.query().trim().length > 0 || this.category() !== 'all',
  );

  /** Counts shown on the filter buttons, so an empty category is obvious. */
  readonly categoryCounts = computed(() => {
    const matches = this.results();
    const counts = new Map<string, number>([['all', matches.length]]);
    for (const category of TOOL_CATEGORIES) {
      counts.set(
        category.id,
        matches.filter((tool) => tool.category === category.id).length,
      );
    }
    return counts;
  });

  ngOnInit(): void {
    this.seo.setPage('TOOLS_HUB.PAGE_TITLE', 'SHELL.META_DESCRIPTION');
  }

  onQueryInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  clearQuery(): void {
    this.query.set('');
  }

  setCategory(id: CategoryFilter): void {
    this.category.set(id);
  }

  /** Escape clears the search box, matching every other search field. */
  onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.clearQuery();
    }
  }
}
