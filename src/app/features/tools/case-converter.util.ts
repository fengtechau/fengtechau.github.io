import { camelCase, capitalCase, kebabCase, pascalCase, snakeCase } from 'change-case';

export type CaseKind =
  'camel' | 'upper' | 'lower' | 'title' | 'kebab' | 'snake' | 'pascal' | 'dot';

export const CASE_OPTIONS: readonly CaseKind[] = [
  'camel',
  'upper',
  'lower',
  'title',
  'kebab',
  'snake',
  'pascal',
  'dot',
];

export const CASE_LABELS: Record<CaseKind, string> = {
  camel: 'camelCase',
  upper: 'UPPER CASE',
  lower: 'lower case',
  title: 'Title Case',
  kebab: 'kebab-case',
  snake: 'snake_case',
  pascal: 'PascalCase',
  dot: 'dot.case',
};

/**
 * Translation keys for the case names that are prose. The identifiers
 * (`camelCase`, `kebab-case`, `snake_case`, `PascalCase`, `dot.case`) read the
 * same in every language, so those keep the literal label above.
 */
export const CASE_LABEL_KEYS: Partial<Record<CaseKind, string>> = {
  upper: 'TOOLS.CASE_UPPER',
  lower: 'TOOLS.CASE_LOWER',
  title: 'TOOLS.CASE_TITLE',
};

export interface TextStats {
  characters: number;
  words: number;
}

/** Character and word counts for the result summary. */
export function textStats(text: string): TextStats {
  const trimmed = text.trim();
  return {
    characters: text.length,
    words: trimmed ? trimmed.split(/\s+/).length : 0,
  };
}

/**
 * Pure text conversion — no framework dependencies, fully unit-tested.
 * Empty input returns an empty string.
 */
export function convertCase(text: string, kind: CaseKind): string {
  if (!text.trim()) {
    return '';
  }

  switch (kind) {
    case 'camel':
      return camelCase(text);
    case 'upper':
      return text.toLocaleUpperCase();
    case 'lower':
      return text.toLocaleLowerCase();
    case 'title':
      return capitalCase(text);
    case 'kebab':
      return kebabCase(text);
    case 'snake':
      return snakeCase(text);
    case 'pascal':
      return pascalCase(text);
    case 'dot':
      // Splitting on word boundaries like every other kind, so `fooBar`,
      // `foo-bar` and `foo bar` all collapse to the same dotted form instead
      // of leaving punctuation and inner capitals in place.
      return text
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[^A-Za-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .join('.')
        .toLowerCase();
  }
}
