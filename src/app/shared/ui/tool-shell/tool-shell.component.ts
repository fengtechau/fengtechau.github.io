import { Component, computed, inject, input, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRight,
  faChevronRight,
  faLayerGroup,
  faLock,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { SeoService } from '../../../core/services/seo.service';
import { recordRecentTool } from '../../../core/tools/recent-tools';
import { ToolId, findTool, relatedTools } from '../../../core/tools/tool-registry';

/**
 * Chrome shared by every free-tool page: breadcrumb back to the tools hub,
 * icon + title + one-line summary, the page body, and a "more tools" row.
 *
 * Individual tools therefore only own their own controls and output, which
 * is what keeps all of them looking like one product.
 */
@Component({
  selector: 'app-tool-shell',
  standalone: true,
  imports: [RouterLink, FontAwesomeModule, TranslatePipe],
  templateUrl: './tool-shell.component.html',
  styleUrl: './tool-shell.component.scss',
})
export class ToolShellComponent implements OnInit {
  private readonly seo = inject(SeoService);

  /** Registry id of the tool being rendered. */
  readonly toolId = input.required<ToolId>();

  /** Widens the content column for grid-heavy tools. */
  readonly wide = input(false);

  /** Hides the "more tools" row (used by the hub page itself). */
  readonly hideRelated = input(false);

  protected readonly icons = {
    faChevronRight,
    faArrowRight,
    faLayerGroup,
    faLock,
  };

  protected readonly tool = computed(() => findTool(this.toolId()));
  protected readonly related = computed(() =>
    this.hideRelated() ? [] : relatedTools(this.toolId()),
  );
  protected readonly runsLocally = computed(() => !this.tool().needsNetwork);

  ngOnInit(): void {
    const tool = this.tool();
    this.seo.setPage(tool.labelKey, tool.descKey);
    recordRecentTool(tool.id);
  }
}
