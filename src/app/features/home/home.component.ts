import { Component, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import {
  faArrowRight,
  faBolt,
  faCheck,
  faComments,
  faDollarSign,
  faEnvelope,
  faScrewdriverWrench,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { SeoService } from '../../core/services/seo.service';
import { featuredTools } from '../../core/tools/tool-registry';

type Tone = 'blue' | 'green' | 'orange' | 'violet';

interface StatItem {
  valueKey: string;
  labelKey: string;
}

interface WhyItem {
  icon: IconDefinition;
  tone: Tone;
  titleKey: string;
  textKey: string;
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink, FontAwesomeModule, TranslatePipe],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
})
export class HomeComponent implements OnInit {
  private readonly seo = inject(SeoService);

  protected readonly icons = {
    faArrowRight,
    faCheck,
    faEnvelope,
  };

  protected readonly heroChips: string[] = [
    'HOME.CHIP_SAME_DAY',
    'HOME.CHIP_FIXED_PRICE',
    'HOME.CHIP_NO_AD_SPEND',
  ];

  protected readonly ctaChips: string[] = [
    'HOME.CTA_CHIP1',
    'HOME.CTA_CHIP2',
    'HOME.CTA_CHIP3',
  ];

  protected readonly stats: StatItem[] = [
    { valueKey: 'HOME.STAT1_VALUE', labelKey: 'HOME.STAT1_LABEL' },
    { valueKey: 'HOME.STAT2_VALUE', labelKey: 'HOME.STAT2_LABEL' },
    { valueKey: 'HOME.STAT3_VALUE', labelKey: 'HOME.STAT3_LABEL' },
    { valueKey: 'HOME.STAT4_VALUE', labelKey: 'HOME.STAT4_LABEL' },
  ];

  protected readonly whyUs: WhyItem[] = [
    {
      icon: faScrewdriverWrench,
      tone: 'blue',
      titleKey: 'HOME.WHY1_TITLE',
      textKey: 'HOME.WHY1_TEXT',
    },
    {
      icon: faDollarSign,
      tone: 'green',
      titleKey: 'HOME.WHY2_TITLE',
      textKey: 'HOME.WHY2_TEXT',
    },
    {
      icon: faBolt,
      tone: 'orange',
      titleKey: 'HOME.WHY3_TITLE',
      textKey: 'HOME.WHY3_TEXT',
    },
    {
      icon: faComments,
      tone: 'violet',
      titleKey: 'HOME.WHY4_TITLE',
      textKey: 'HOME.WHY4_TEXT',
    },
  ];

  /**
   * The bento reads the shared tool registry rather than a local list, so a
   * tool added there appears here without a template edit. The first entry
   * is the "feature" tile.
   */
  protected readonly bentoTools = featuredTools(3);

  ngOnInit(): void {
    this.seo.setPage('HOME.PAGE_TITLE', 'SHELL.META_DESCRIPTION');
  }
}
