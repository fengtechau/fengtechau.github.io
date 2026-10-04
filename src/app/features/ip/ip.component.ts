import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faCheck, faCopy, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '@ngx-translate/core';

import { ClipboardService } from '../../core/services/clipboard.service';
import { ToolShellComponent } from '../../shared/ui/tool-shell/tool-shell.component';
import { IpInfo, IpService } from './ip.service';
import { isPrivateAddress } from './ip.utils';

type IpStatus = 'loading' | 'success' | 'error';

/**
 * Public IP lookup.
 *
 * The page chrome (breadcrumb, icon, title and summary) comes from the shared
 * tool shell; this component owns the request state and the result panel.
 */
@Component({
  selector: 'app-ip',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe, ToolShellComponent],
  templateUrl: './ip.component.html',
  styleUrl: './ip.component.scss',
})
export class IpComponent implements OnInit {
  private readonly ipService = inject(IpService);
  private readonly clipboard = inject(ClipboardService);

  protected readonly icons = {
    faCopy,
    faCheck,
    faRotateRight,
  };

  readonly status = signal<IpStatus>('loading');
  readonly info = signal<IpInfo | null>(null);
  readonly errorKey = signal('');

  readonly copied = computed(() => this.clipboard.isCopied('ip'));

  /** True when the lookup returned an address that is not publicly routable. */
  readonly isPrivate = computed(() => isPrivateAddress(this.info()?.ip ?? ''));

  ngOnInit(): void {
    this.loadIpDetails();
  }

  loadIpDetails(): void {
    this.status.set('loading');
    this.errorKey.set('');
    this.info.set(null);

    this.ipService.getIpInfo().subscribe({
      next: (info) => {
        this.info.set(info);
        this.status.set('success');
      },
      error: () => {
        this.errorKey.set('IP.ERROR');
        this.status.set('error');
      },
    });
  }

  async copyIp(): Promise<void> {
    const ip = this.info()?.ip;
    if (!ip || ip === 'N/A') {
      return;
    }
    await this.clipboard.copyWithFeedback(ip, 'ip');
  }
}
