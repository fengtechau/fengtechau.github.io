import {
  AfterViewInit,
  Component,
  ElementRef,
  inject,
  OnInit,
  viewChild,
} from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faBolt, faChevronDown, faQuoteLeft } from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { SeoService } from '../../core/services/seo.service';

/** One full rotation of the About ring badge. */
const BADGE_SPIN_MS = 16000;

interface FaqItem {
  qKey: string;
  aKey: string;
}

@Component({
  selector: 'app-about',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe],
  templateUrl: './about.component.html',
  styleUrl: './about.component.scss',
})
export class AboutComponent implements AfterViewInit, OnInit {
  private readonly seo = inject(SeoService);

  private readonly badgeRing = viewChild<ElementRef<SVGGElement>>('badgeRing');

  protected readonly icons = {
    faBolt,
    faChevronDown,
    faQuoteLeft,
  };

  protected readonly faqs: FaqItem[] = [
    { qKey: 'HOME.FAQ1_Q', aKey: 'HOME.FAQ1_A' },
    { qKey: 'HOME.FAQ2_Q', aKey: 'HOME.FAQ2_A' },
    { qKey: 'HOME.FAQ3_Q', aKey: 'HOME.FAQ3_A' },
    { qKey: 'HOME.FAQ4_Q', aKey: 'HOME.FAQ4_A' },
    { qKey: 'HOME.FAQ5_Q', aKey: 'HOME.FAQ5_A' },
    { qKey: 'HOME.FAQ6_Q', aKey: 'HOME.FAQ6_A' },
    { qKey: 'HOME.FAQ7_Q', aKey: 'HOME.FAQ7_A' },
  ];

  ngOnInit(): void {
    this.seo.setPage('HOME.ABOUT_TITLE', 'SHELL.META_DESCRIPTION');
  }

  ngAfterViewInit(): void {
    const ring = this.badgeRing()?.nativeElement;
    if (!ring) {
      return;
    }

    // The CSS rule in `styles.scss` cannot reach a Web Animations API
    // rotation, so the decorative spin opts out of its own accord.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    ring.style.transformOrigin = '70px 70px';
    ring.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
      duration: BADGE_SPIN_MS,
      iterations: Infinity,
      easing: 'linear',
    });
  }
}
