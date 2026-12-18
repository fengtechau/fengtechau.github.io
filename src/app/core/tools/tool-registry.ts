import {
  faCalculator,
  faClock,
  faCodeCompare,
  faCode,
  faEthernet,
  faFont,
  faFingerprint,
  faImage,
  faKey,
  faMusic,
  faNetworkWired,
  faPalette,
  faQrcode,
  faRightLeft,
  faTableCells,
  faUserShield,
  faWandMagicSparkles,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';

/**
 * The single source of truth for every free tool on the site.
 *
 * Navigation, the tools hub, the command palette, the home-page bento and
 * each tool page's breadcrumb all read from here, so adding a tool means
 * adding one entry plus its route — never editing five templates.
 */
export type ToolId =
  | 'ip'
  | 'subnet'
  | 'texttools'
  | 'json'
  | 'encode'
  | 'hash'
  | 'password'
  | 'contrast'
  | 'image'
  | 'qrcode'
  | 'gst'
  | 'timezone'
  | 'redact'
  | 'diff'
  | 'metronome';

export type ToolCategory = 'network' | 'everyday' | 'developer' | 'design' | 'music';

export type ToolTone = 'blue' | 'green' | 'orange' | 'violet';

export interface ToolDefinition {
  /** Route segment and translation-key stem, e.g. `subnet`. */
  readonly id: ToolId;
  readonly path: string;
  readonly labelKey: string;
  readonly descKey: string;
  readonly ariaKey: string;
  readonly category: ToolCategory;
  readonly icon: IconDefinition;
  readonly tone: ToolTone;
  /**
   * Extra, untranslated search terms (lowercase). Product names, file
   * extensions and synonyms users type but that never appear on screen.
   */
  readonly keywords: string;
  /** Shown in the home-page bento, largest first. */
  readonly featured?: boolean;
  /** Marks a tool added in the most recent quarterly refresh. */
  readonly isNew?: boolean;
  /** True when the tool needs a third-party request (currently only IP lookup). */
  readonly needsNetwork?: boolean;
}

export interface ToolCategoryDefinition {
  readonly id: ToolCategory;
  readonly labelKey: string;
  readonly descKey: string;
  readonly icon: IconDefinition;
  readonly tone: ToolTone;
}

export const TOOL_CATEGORIES: readonly ToolCategoryDefinition[] = [
  {
    id: 'network',
    labelKey: 'CATALOG.CATEGORY.NETWORK',
    descKey: 'CATALOG.CATEGORY.NETWORK_DESC',
    icon: faNetworkWired,
    tone: 'blue',
  },
  {
    id: 'everyday',
    labelKey: 'CATALOG.CATEGORY.EVERYDAY',
    descKey: 'CATALOG.CATEGORY.EVERYDAY_DESC',
    icon: faWandMagicSparkles,
    tone: 'green',
  },
  {
    id: 'developer',
    labelKey: 'CATALOG.CATEGORY.DEVELOPER',
    descKey: 'CATALOG.CATEGORY.DEVELOPER_DESC',
    icon: faCode,
    tone: 'violet',
  },
  {
    id: 'design',
    labelKey: 'CATALOG.CATEGORY.DESIGN',
    descKey: 'CATALOG.CATEGORY.DESIGN_DESC',
    icon: faPalette,
    tone: 'orange',
  },
  {
    id: 'music',
    labelKey: 'CATALOG.CATEGORY.MUSIC',
    descKey: 'CATALOG.CATEGORY.MUSIC_DESC',
    icon: faMusic,
    tone: 'blue',
  },
];

/**
 * Every tool, in hub display order. `featured` entries fill the home-page
 * bento first, so the strongest three lead.
 */
export const TOOLS: readonly ToolDefinition[] = [
  {
    id: 'ip',
    path: '/ip',
    labelKey: 'CATALOG.IP.LABEL',
    descKey: 'CATALOG.IP.DESC',
    ariaKey: 'CATALOG.IP.ARIA',
    category: 'network',
    icon: faNetworkWired,
    tone: 'blue',
    keywords:
      'ip address ipv4 ipv6 isp lookup my ip geo location public wan what is my ip',
    needsNetwork: true,
  },
  {
    id: 'subnet',
    path: '/subnet',
    labelKey: 'CATALOG.SUBNET.LABEL',
    descKey: 'CATALOG.SUBNET.DESC',
    ariaKey: 'CATALOG.SUBNET.ARIA',
    category: 'network',
    icon: faEthernet,
    tone: 'green',
    keywords:
      'subnet cidr netmask mask prefix gateway broadcast wildcard vlsm vlan ipv4 calculator network address host range',
  },
  {
    id: 'qrcode',
    path: '/qrcode',
    labelKey: 'CATALOG.QRCODE.LABEL',
    descKey: 'CATALOG.QRCODE.DESC',
    ariaKey: 'CATALOG.QRCODE.ARIA',
    category: 'everyday',
    icon: faQrcode,
    tone: 'violet',
    keywords:
      'qr code generator wifi vcard business card url svg png download menu contactless qrcode',
  },
  {
    id: 'image',
    path: '/image',
    labelKey: 'CATALOG.IMAGE.LABEL',
    descKey: 'CATALOG.IMAGE.DESC',
    ariaKey: 'CATALOG.IMAGE.ARIA',
    category: 'design',
    icon: faImage,
    tone: 'orange',
    keywords:
      'image compress resize convert jpeg jpg png webp photo shrink optimise optimise for web avatar thumbnails',
  },
  {
    id: 'password',
    path: '/password',
    labelKey: 'CATALOG.PASSWORD.LABEL',
    descKey: 'CATALOG.PASSWORD.DESC',
    ariaKey: 'CATALOG.PASSWORD.ARIA',
    category: 'everyday',
    icon: faKey,
    tone: 'green',
    keywords:
      'password generator passphrase strong random secure entropy pin memorable diceware credential wifi password',
  },
  {
    id: 'hash',
    path: '/hash',
    labelKey: 'CATALOG.HASH.LABEL',
    descKey: 'CATALOG.HASH.DESC',
    ariaKey: 'CATALOG.HASH.ARIA',
    category: 'developer',
    icon: faFingerprint,
    tone: 'violet',
    keywords:
      'hash checksum sha256 sha1 sha512 digest md5 verify integrity file hash download iso compare',
  },
  {
    id: 'encode',
    path: '/encode',
    labelKey: 'CATALOG.ENCODE.LABEL',
    descKey: 'CATALOG.ENCODE.DESC',
    ariaKey: 'CATALOG.ENCODE.ARIA',
    category: 'developer',
    icon: faRightLeft,
    tone: 'blue',
    keywords:
      'base64 base64url url encode decode percent encoding html entities hex jwt token query string escaper',
  },
  {
    id: 'json',
    path: '/json',
    labelKey: 'CATALOG.JSON.LABEL',
    descKey: 'CATALOG.JSON.DESC',
    ariaKey: 'CATALOG.JSON.ARIA',
    category: 'developer',
    icon: faTableCells,
    tone: 'green',
    keywords:
      'json formatter beautify minify validate pretty print sort keys json lint api payload',
  },
  {
    id: 'texttools',
    path: '/texttools',
    labelKey: 'CATALOG.CASE.LABEL',
    descKey: 'CATALOG.CASE.DESC',
    ariaKey: 'CATALOG.CASE.ARIA',
    category: 'developer',
    icon: faFont,
    tone: 'orange',
    keywords:
      'case converter camel snake kebab pascal title upper lower sentence constant text transform rename variable',
  },
  {
    id: 'contrast',
    path: '/contrast',
    labelKey: 'CATALOG.CONTRAST.LABEL',
    descKey: 'CATALOG.CONTRAST.DESC',
    ariaKey: 'CATALOG.CONTRAST.ARIA',
    category: 'design',
    icon: faPalette,
    tone: 'blue',
    keywords:
      'colour color contrast checker wcag accessibility aa aaa ratio luminance hex rgb readable text contrast',
  },
  {
    id: 'redact',
    path: '/redact',
    labelKey: 'CATALOG.REDACT.LABEL',
    descKey: 'CATALOG.REDACT.DESC',
    ariaKey: 'CATALOG.REDACT.ARIA',
    category: 'everyday',
    icon: faUserShield,
    tone: 'violet',
    keywords:
      'redact redaction privacy scrub scrubber anonymise anonymize pii personal information ai prompt safe share mask sensitive email phone card abn ip',
    featured: true,
    isNew: true,
  },
  {
    id: 'timezone',
    path: '/timezone',
    labelKey: 'CATALOG.TIMEZONE.LABEL',
    descKey: 'CATALOG.TIMEZONE.DESC',
    ariaKey: 'CATALOG.TIMEZONE.ARIA',
    category: 'everyday',
    icon: faClock,
    tone: 'blue',
    keywords:
      'time zone timezone world clock meeting planner overlap sydney converter dst daylight saving schedule call australia',
    featured: true,
    isNew: true,
  },
  {
    id: 'gst',
    path: '/gst',
    labelKey: 'CATALOG.GST.LABEL',
    descKey: 'CATALOG.GST.DESC',
    ariaKey: 'CATALOG.GST.ARIA',
    category: 'everyday',
    icon: faCalculator,
    tone: 'green',
    keywords:
      'gst australia tax invoice abn acn business number validator 10 percent inclusive exclusive calculator bas',
    featured: true,
  },
  {
    id: 'diff',
    path: '/diff',
    labelKey: 'CATALOG.DIFF.LABEL',
    descKey: 'CATALOG.DIFF.DESC',
    ariaKey: 'CATALOG.DIFF.ARIA',
    category: 'developer',
    icon: faCodeCompare,
    tone: 'orange',
    keywords:
      'diff compare text changes revisions drafts contracts patch check differences lines before after',
    isNew: true,
  },
  {
    id: 'metronome',
    path: '/metronome',
    labelKey: 'CATALOG.METRONOME.LABEL',
    descKey: 'CATALOG.METRONOME.DESC',
    ariaKey: 'CATALOG.METRONOME.ARIA',
    category: 'music',
    icon: faMusic,
    tone: 'violet',
    keywords:
      'metronome tempo bpm practice musician timing beat click tap rhythm time signature',
  },
];

const TOOLS_BY_ID = new Map<ToolId, ToolDefinition>(
  TOOLS.map((tool) => [tool.id, tool]),
);

export function findTool(id: ToolId): ToolDefinition {
  const tool = TOOLS_BY_ID.get(id);
  if (!tool) {
    throw new Error(`Unknown tool id: ${id}`);
  }
  return tool;
}

export function toolsInCategory(category: ToolCategory): readonly ToolDefinition[] {
  return TOOLS.filter((tool) => tool.category === category);
}

/** Tools for the home-page bento: the featured ones, padded if needed. */
export function featuredTools(limit = 3): readonly ToolDefinition[] {
  const featured = TOOLS.filter((tool) => tool.featured);
  const rest = TOOLS.filter((tool) => !tool.featured);
  return [...featured, ...rest].slice(0, limit);
}

/**
 * "More like this" links for the bottom of a tool page: same category
 * first, then whatever else fills the row.
 */
export function relatedTools(id: ToolId, limit = 3): readonly ToolDefinition[] {
  const self = findTool(id);
  const sameCategory = TOOLS.filter(
    (tool) => tool.id !== id && tool.category === self.category,
  );
  const others = TOOLS.filter(
    (tool) => tool.id !== id && tool.category !== self.category,
  );
  return [...sameCategory, ...others].slice(0, limit);
}
