import { Injectable, signal } from '@angular/core';

/** How long a "Copied" confirmation stays on screen. */
const FEEDBACK_MS = 1700;

/**
 * Clipboard access with a graceful fallback and built-in "Copied"
 * feedback, shared by every tool.
 *
 * `navigator.clipboard` is unavailable on the insecure origins a tool page
 * may be opened from (plain `http://`, some embedded webviews), so the
 * legacy `execCommand` path is kept as a fallback rather than silently
 * failing.
 */
@Injectable({ providedIn: 'root' })
export class ClipboardService {
  private readonly copiedKey = signal<string | null>(null);
  private timer: number | undefined;

  /** True while the control identified by `key` should show its success state. */
  isCopied(key = 'default'): boolean {
    return this.copiedKey() === key;
  }

  /** Copies text; returns whether it reached the clipboard. */
  async copy(text: string): Promise<boolean> {
    if (!text) {
      return false;
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the legacy path.
    }

    return this.copyLegacy(text);
  }

  /** Copies and flashes the success state for the given control. */
  async copyWithFeedback(text: string, key = 'default'): Promise<boolean> {
    const ok = await this.copy(text);
    if (!ok) {
      return false;
    }

    this.copiedKey.set(key);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.copiedKey.set(null), FEEDBACK_MS);
    return true;
  }

  private copyLegacy(text: string): boolean {
    let scratch: HTMLTextAreaElement | undefined;
    try {
      scratch = document.createElement('textarea');
      scratch.value = text;
      scratch.setAttribute('readonly', '');
      scratch.style.position = 'fixed';
      scratch.style.top = '-1000px';
      scratch.style.opacity = '0';
      document.body.appendChild(scratch);
      scratch.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      // Removed in `finally`: leaving the scratch field in the DOM would keep
      // it focusable and hold the selection.
      scratch?.remove();
    }
  }
}
