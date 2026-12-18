import { Routes } from '@angular/router';

/**
 * Application routes. Every feature page is lazy-loaded so the initial
 * bundle contains only the shell.
 *
 * Tool routes mirror `src/app/core/tools/tool-registry.ts`; the registry
 * drives navigation, the tools hub and the command palette, while these
 * entries decide what actually gets downloaded.
 */
export const routes: Routes = [
  { path: '', redirectTo: 'home', pathMatch: 'full' },
  {
    path: 'home',
    loadComponent: () =>
      import('./features/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'services',
    loadComponent: () =>
      import('./features/services/services.component').then((m) => m.ServicesComponent),
  },
  {
    path: 'about',
    loadComponent: () =>
      import('./features/about/about.component').then((m) => m.AboutComponent),
  },
  {
    path: 'contact',
    loadComponent: () =>
      import('./features/contact/contact.component').then((m) => m.ContactComponent),
  },

  // ---- Free tools -------------------------------------------------------
  {
    path: 'tools',
    loadComponent: () =>
      import('./features/tools-hub/tools-hub.component').then(
        (m) => m.ToolsHubComponent,
      ),
  },
  {
    path: 'ip',
    loadComponent: () =>
      import('./features/ip/ip.component').then((m) => m.IpComponent),
  },
  {
    path: 'subnet',
    loadComponent: () =>
      import('./features/subnet/subnet.component').then((m) => m.SubnetComponent),
  },
  {
    path: 'texttools',
    loadComponent: () =>
      import('./features/tools/tools.component').then((m) => m.ToolsComponent),
  },
  {
    path: 'json',
    loadComponent: () =>
      import('./features/json/json.component').then((m) => m.JsonComponent),
  },
  {
    path: 'encode',
    loadComponent: () =>
      import('./features/encode/encode.component').then((m) => m.EncodeComponent),
  },
  {
    path: 'hash',
    loadComponent: () =>
      import('./features/hash/hash.component').then((m) => m.HashComponent),
  },
  {
    path: 'password',
    loadComponent: () =>
      import('./features/password/password.component').then((m) => m.PasswordComponent),
  },
  {
    path: 'contrast',
    loadComponent: () =>
      import('./features/contrast/contrast.component').then((m) => m.ContrastComponent),
  },
  {
    path: 'image',
    loadComponent: () =>
      import('./features/image/image.component').then((m) => m.ImageComponent),
  },
  {
    path: 'qrcode',
    loadComponent: () =>
      import('./features/qrcode/qrcode.component').then((m) => m.QrcodeComponent),
  },
  {
    path: 'gst',
    loadComponent: () =>
      import('./features/gst/gst.component').then((m) => m.GstComponent),
  },
  {
    path: 'timezone',
    loadComponent: () =>
      import('./features/timezone/timezone.component').then((m) => m.TimezoneComponent),
  },
  {
    path: 'redact',
    loadComponent: () =>
      import('./features/redact/redact.component').then((m) => m.RedactComponent),
  },
  {
    path: 'diff',
    loadComponent: () =>
      import('./features/diff/diff.component').then((m) => m.DiffComponent),
  },
  {
    path: 'metronome',
    loadComponent: () =>
      import('./features/metronome/metronome.component').then(
        (m) => m.MetronomeComponent,
      ),
  },

  { path: '**', redirectTo: 'home' },
];
