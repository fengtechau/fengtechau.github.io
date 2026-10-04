import { DestroyRef, DOCUMENT, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { TranslateService } from '@ngx-translate/core';

/** Brand suffix appended to every page title. */
const SITE_NAME = 'FENG TECH';

/** Origin used for canonical links — the custom domain, not the GitHub Pages host. */
const SITE_ORIGIN = 'https://www.fengtech.com.au';

interface PageMeta {
  titleKey: string;
  descKey?: string;
}

/**
 * Owns everything in `<head>` that depends on the current route or
 * language: title, description, canonical link, Open Graph and Twitter
 * cards.
 *
 * Pages register translation *keys* rather than resolved strings, so the
 * metadata is re-applied automatically when the visitor switches between
 * English and Chinese — the behaviour the previous title-only service was
 * missing.
 */
@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly titleService = inject(Title);
  private readonly meta = inject(Meta);
  private readonly translate = inject(TranslateService);
  private readonly document = inject(DOCUMENT);

  private current: PageMeta | null = null;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.apply());
  }

  /** Registers the metadata for the active page and applies it immediately. */
  setPage(titleKey: string, descKey?: string): void {
    this.current = { titleKey, descKey };
    this.apply();
  }

  private apply(): void {
    const page = this.current;
    if (!page) {
      return;
    }

    const lang = this.translate.currentLang() ?? 'en';
    const title = this.translate.instant(page.titleKey);
    const fullTitle = `${title} · ${SITE_NAME}`;

    this.titleService.setTitle(fullTitle);
    this.setTag({ property: 'og:title' }, fullTitle);
    this.setTag({ name: 'twitter:title' }, fullTitle);
    this.setTag({ property: 'og:locale' }, lang === 'zh' ? 'zh_CN' : 'en_AU');
    this.setTag({ property: 'og:type' }, 'website');
    this.setTag({ property: 'og:site_name' }, 'FengTech');

    if (page.descKey) {
      const description = this.translate.instant(page.descKey);
      this.setTag({ name: 'description' }, description);
      this.setTag({ property: 'og:description' }, description);
      this.setTag({ name: 'twitter:description' }, description);
    }

    this.setCanonical();
  }

  private setTag(selector: Record<string, string>, content: string): void {
    this.meta.updateTag({ ...selector, content });
  }

  /**
   * Keeps a single canonical link in sync with the current URL, minus any
   * query string or fragment, so `?lang=…`-style noise never splits the
   * page in search results.
   */
  private setCanonical(): void {
    const head = this.document.head;
    if (!head) {
      return;
    }

    const path = this.document.location?.pathname ?? '/';
    const href = `${SITE_ORIGIN}${path === '/home' ? '/' : path}`;

    let link = head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = this.document.createElement('link');
      link.setAttribute('rel', 'canonical');
      head.appendChild(link);
    }
    link.setAttribute('href', href);
  }
}
