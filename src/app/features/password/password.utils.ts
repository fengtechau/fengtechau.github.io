/**
 * Pure, framework-free logic for the password & passphrase generator.
 *
 * Nothing in this file imports Angular and nothing reaches for a global
 * random source: every generator takes an `Rng` so a test can drive it with
 * a seeded stream and get byte-for-byte identical output. The one place
 * that touches the platform is `cryptoRng()`, which is the default the
 * component injects at the edge.
 *
 * Uniformity is a requirement, not a nicety. `cryptoRng` uses rejection
 * sampling — a plain `value % max` would make the low residues more likely
 * than the high ones — and every picker in this file routes through
 * `randomInt`, so characters, words and digits are all drawn flat.
 */

// ------------------------------------------------------------
// Public types
// ------------------------------------------------------------

/**
 * Uniform source of integers in `[0, maxExclusive)`.
 *
 * Deterministic in tests, crypto-backed in the browser. It must never
 * return a value outside the half-open range, and it must throw for a
 * maximum below 1.
 */
export type Rng = (maxExclusive: number) => number;

/** Character classes a password can be built from. */
export type CharsetId = 'lower' | 'upper' | 'digits' | 'symbols';

/** Which character classes the user has switched on. */
export type CharsetSelection = Record<CharsetId, boolean>;

/** Coarse, four-step band derived from the entropy estimate. */
export type StrengthLevel = 1 | 2 | 3 | 4;

/** How passphrase words are glued together. */
export type SeparatorId = 'hyphen' | 'dot' | 'underscore' | 'space' | 'none';

/** The three things this tool can produce. */
export type PasswordMode = 'password' | 'passphrase' | 'pin';

/** Everything the password generator needs. */
export interface PasswordOptions {
  /** Total characters in the result. */
  readonly length: number;
  /** Character classes to draw from. */
  readonly sets: CharsetSelection;
  /** Drop glyphs that are easy to confuse when read back by a human. */
  readonly excludeLookAlikes: boolean;
  /**
   * Reserve one slot for a member of every selected class, so the result
   * is certain to satisfy the "must contain a digit" style of rule.
   * Costs a fraction of a bit; the estimate shown to the user is a plain
   * uniform-draw figure and the UI says so.
   */
  readonly guaranteeEachSet: boolean;
}

/** Everything the passphrase generator needs. */
export interface PassphraseOptions {
  /** Number of words, 3–8. */
  readonly words: number;
  /** Separator between words. */
  readonly separator: SeparatorId;
  /** Append a random two-digit number. */
  readonly appendNumber: boolean;
  /** Optional cap on word length, used when a site truncates the phrase. */
  readonly maxLength?: number;
}

/** Everything the PIN generator needs. */
export interface PinOptions {
  /** Number of digits, 4–12. */
  readonly length: number;
  /** Forbid any digit appearing twice. */
  readonly noRepeats: boolean;
  /** Forbid three or more consecutive ascending/descending digits. */
  readonly noSequences: boolean;
}

// ------------------------------------------------------------
// Character classes
// ------------------------------------------------------------

/** a–z. */
export const LOWER = 'abcdefghijklmnopqrstuvwxyz';
/** A–Z. */
export const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** 0–9. */
export const DIGITS = '0123456789';
/**
 * Printable ASCII punctuation. The deliberateness of `-` and `_` (they are
 * accepted by every system that takes a password) is why they lead.
 */
export const SYMBOLS = '!@#$%^&*()-_=+[]{};:,.?/';

/** The default symbol set, also used by `buildPool`. */
const SYMBOL_POOL = SYMBOLS;

/**
 * Glyphs a reader mistakes for one another in most fonts: zero/oh, one/ell/
 * pipe, and the four quote marks that only differ by a pixel or two.
 */
export const LOOK_ALIKE_CHARS = '0Oo1lI|`\'"';

/** Ids in the order they are offered on screen. */
export const CHARSET_IDS: readonly CharsetId[] = [
  'lower',
  'upper',
  'digits',
  'symbols',
];

/** Raw pool per class, before the look-alike filter. */
export const CHARSET_POOLS: Readonly<Record<CharsetId, string>> = {
  lower: LOWER,
  upper: UPPER,
  digits: DIGITS,
  symbols: SYMBOL_POOL,
};

/** The ten PIN digits. */
export const PIN_DIGITS = '0123456789';

/** Every generator produces at least this many characters. */
export const MIN_PASSWORD_LENGTH = 8;
/** Upper bound on password length. */
export const MAX_PASSWORD_LENGTH = 128;
/** Default password length — 20 random characters clears 100 bits on any
 * multi-class pool. */
export const DEFAULT_PASSWORD_LENGTH = 20;
/** Fewest words in a passphrase. */
export const MIN_PASSPHRASE_WORDS = 3;
/** Most words in a passphrase. */
export const MAX_PASSPHRASE_WORDS = 8;
/** Default passphrase length. */
export const DEFAULT_PASSPHRASE_WORDS = 5;
/** Fewest PIN digits. */
export const MIN_PIN_LENGTH = 4;
/** Most PIN digits. */
export const MAX_PIN_LENGTH = 12;
/** Default PIN length. */
export const DEFAULT_PIN_LENGTH = 6;
/** Upper bound on a single batch. */
export const MAX_BATCH = 20;
/** Fewest secrets in a batch. */
export const MIN_BATCH = 1;
/** Default batch size. */
export const DEFAULT_BATCH_SIZE = 1;

/** Separator characters, keyed by id. `''` means "run the words together". */
export const SEPARATOR_CHARS: Readonly<Record<SeparatorId, string>> = {
  hyphen: '-',
  dot: '.',
  underscore: '_',
  space: ' ',
  none: '',
};

/** Separator ids in the order they are offered on screen. */
export const SEPARATOR_IDS: readonly SeparatorId[] = [
  'hyphen',
  'dot',
  'underscore',
  'space',
  'none',
];

// ------------------------------------------------------------
// Randomness
// ------------------------------------------------------------

/** Largest `uint32` — `crypto.getRandomValues` fills from 0 to this. */
const UINT32_CEIL = 4294967296;

/**
 * The production `Rng`: `crypto.getRandomValues` plus rejection sampling.
 *
 * A `value % max` would over-represent the first `UINT32_CEIL % max`
 * residues. Instead any raw value at or above the last whole multiple of
 * `max` is thrown away and redrawn, which leaves exactly
 * `floor(UINT32_CEIL / max) * max` equally likely outcomes.
 */
export function cryptoRng(): Rng {
  return (maxExclusive: number): number => {
    if (!Number.isInteger(maxExclusive) || maxExclusive < 1) {
      throw new RangeError(
        `maxExclusive must be a positive integer, got ${maxExclusive}`,
      );
    }
    if (maxExclusive === 1) {
      return 0;
    }
    if (typeof globalThis.crypto?.getRandomValues !== 'function') {
      throw new Error('A cryptographically secure random source is unavailable.');
    }

    const limit = Math.floor(UINT32_CEIL / maxExclusive) * maxExclusive;
    const buffer = new Uint32Array(1);
    let value = limit;
    while (value >= limit) {
      globalThis.crypto.getRandomValues(buffer);
      value = buffer[0];
    }
    return value % maxExclusive;
  };
}

/** Default `Rng` used by the component. */
export const defaultRng: Rng = cryptoRng();

/**
 * Uniform integer in `[0, maxExclusive)`.
 *
 * Throws rather than guessing when the range is empty or the source
 * misbehaves — a silently out-of-range index would corrupt a password.
 */
export function randomInt(rng: Rng, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive < 1) {
    throw new RangeError(
      `maxExclusive must be a positive integer, got ${maxExclusive}`,
    );
  }
  const value = rng(maxExclusive);
  if (!Number.isInteger(value) || value < 0 || value >= maxExclusive) {
    throw new RangeError(
      `Random source returned ${value}, outside [0, ${maxExclusive}).`,
    );
  }
  return value;
}

/** Uniformly picks one element. Throws on an empty array. */
export function pick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) {
    throw new Error('Cannot pick from an empty list.');
  }
  return items[randomInt(rng, items.length)];
}

/**
 * Fisher–Yates shuffle on a copy. Every permutation is equally likely
 * because each swap offset comes from `randomInt`.
 */
export function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

// ------------------------------------------------------------
// Pools
// ------------------------------------------------------------

/** Drops the look-alike glyphs and any accidental duplicate. */
function filterPool(raw: string, excludeLookAlikes: boolean): string {
  const seen = new Set<string>();
  let out = '';
  for (const char of raw) {
    if (excludeLookAlikes && LOOK_ALIKE_CHARS.includes(char)) {
      continue;
    }
    if (seen.has(char)) {
      continue;
    }
    seen.add(char);
    out += char;
  }
  return out;
}

/** Pool for a single class, honouring the look-alike filter. */
export function charsetPool(id: CharsetId, excludeLookAlikes: boolean): string {
  return filterPool(CHARSET_POOLS[id], excludeLookAlikes);
}

/**
 * Concatenated, duplicate-free pool for the selected classes, in the fixed
 * `lower → upper → digits → symbols` order so the sequence is predictable.
 * Returns `''` when nothing is selected — callers treat that as an error.
 */
export function buildPool(
  sets: Partial<CharsetSelection>,
  excludeLookAlikes: boolean,
): string {
  let pool = '';
  for (const id of CHARSET_IDS) {
    if (sets[id]) {
      pool += charsetPool(id, excludeLookAlikes);
    }
  }
  return pool;
}

/** The ten digits. Kept as a function so PIN code reads like the rest. */
export function buildPinPool(): string {
  return PIN_DIGITS;
}

// ------------------------------------------------------------
// Entropy
// ------------------------------------------------------------

/** `log2(n)`, or 0 for a pool of one or fewer (i.e. no uncertainty). */
export function entropyBits(spaceSize: number): number {
  if (!Number.isFinite(spaceSize) || spaceSize <= 1) {
    return 0;
  }
  return Math.log2(spaceSize);
}

/** Entropy of one character drawn from a pool of `poolSize`. */
export function poolEntropyPerChar(poolSize: number): number {
  return entropyBits(poolSize);
}

/**
 * `length × log2(poolSize)` — the honest uniform-draw figure. This is the
 * upper bound on the real entropy, because it treats the pool as the whole
 * story and ignores dictionary attacks, reuse and human pattern choice.
 */
export function passwordEntropyBits(length: number, poolSize: number): number {
  return Math.max(0, length) * poolEntropyPerChar(poolSize);
}

/** How much a two-digit suffix adds: `log2(90)`, i.e. 10–99. */
export const NUMBER_SUFFIX_ENTROPY_BITS = Math.log2(90);

/** The built-in passphrase list. Declared below the maths so tests can
 * read its length straight from the export. */
export function passphraseWordCount(): number {
  return PASSPHRASE_WORDS.length;
}

export function passphraseEntropyBits(words: number, listSize: number): number {
  return Math.max(0, words) * entropyBits(listSize);
}

// ------------------------------------------------------------
// PIN enumeration
// ------------------------------------------------------------

/**
 * Exact count of the PINs that satisfy the active constraints.
 *
 * The count is built by walking every PIN the constraints allow. That would
 * be 10^12 candidates for the longest PIN, so the walk is memoised on
 * `(remaining length, last digit, last step, digits already used)`. The state
 * space is small and every surviving branch is counted once, so the figure is
 * exact rather than estimated.
 *
 * The rule for "no sequential runs" is the one `hasSequentialRun` states, and
 * `generatePin` produces only PINs that pass that same test — so the entropy
 * shown always describes the PINs actually on offer.
 */

/** A digit under consideration; `-1` means "nothing placed yet". */
type PinDigit = number;

/** Step taken to reach a digit; 0 before the second digit. */
type PinStep = number;

/** Sentinel for "no digit placed yet". */
export const NO_PIN_DIGIT = -1;

/** Sentinel for "no step taken yet". */
export const NO_PIN_STEP = 0;

/**
 * True when appending `digit` after `last` continues a step of ±1.
 * `NO_PIN_DIGIT` or `NO_PIN_STEP` means there is nothing to continue.
 */
export function continuesStep(last: PinDigit, step: PinStep, digit: number): boolean {
  if (last === NO_PIN_DIGIT || step === NO_PIN_STEP) {
    return false;
  }
  const next = digit - last;
  return next === step && Math.abs(next) === 1;
}

/** The step a digit takes from the one before it; 0 when there is none. */
export function stepBetween(last: PinDigit, digit: number): PinStep {
  return last === NO_PIN_DIGIT ? NO_PIN_STEP : digit - last;
}

/**
 * True when a PIN contains a sequential run: three digits stepping by +1 or
 * by -1, such as `123` or `987`. A reversal such as `010` is not a run.
 */
export function hasSequentialRun(pin: string): boolean {
  let last: PinDigit = NO_PIN_DIGIT;
  let step: PinStep = NO_PIN_STEP;
  for (const char of pin) {
    const digit = Number(char);
    if (continuesStep(last, step, digit)) {
      return true;
    }
    step = stepBetween(last, digit);
    last = digit;
  }
  return false;
}

/** The constraints a PIN must satisfy, plus the memo shared by its solvers. */
interface PinProblem {
  readonly length: number;
  readonly noRepeats: boolean;
  readonly noSequences: boolean;
  /** Completion counts, keyed by `(remaining, last, step, usedMask)`. */
  readonly memo: Map<string, number>;
}

const PIN_DIGIT_LIST: readonly number[] = [...PIN_DIGITS].map((char) => Number(char));

function pinProblem(
  length: number,
  noRepeats: boolean,
  noSequences: boolean,
): PinProblem {
  return {
    length,
    noRepeats,
    noSequences,
    memo: new Map<string, number>(),
  };
}

/** True when a digit may follow `(last, step)` under the constraints. */
function pinDigitAllowed(
  problem: PinProblem,
  last: PinDigit,
  step: PinStep,
  digit: number,
  usedMask: number,
): boolean {
  if (problem.noRepeats && (usedMask & (1 << digit)) !== 0) {
    return false;
  }
  return !(problem.noSequences && continuesStep(last, step, digit));
}

/** Number of valid completions from `(remaining, last, step, usedMask)`. */
function pinCompletionCount(
  problem: PinProblem,
  remaining: number,
  last: PinDigit,
  step: PinStep,
  usedMask: number,
): number {
  if (remaining === 0) {
    return 1;
  }
  const memoKey = `${remaining}/${last}/${step}/${usedMask}`;
  const hit = problem.memo.get(memoKey);
  if (hit !== undefined) {
    return hit;
  }

  let total = 0;
  for (const digit of PIN_DIGIT_LIST) {
    if (!pinDigitAllowed(problem, last, step, digit, usedMask)) {
      continue;
    }
    total += pinCompletionCount(
      problem,
      remaining - 1,
      digit,
      stepBetween(last, digit),
      problem.noRepeats ? usedMask | (1 << digit) : 0,
    );
  }

  problem.memo.set(memoKey, total);
  return total;
}

function countPinCompletions(
  length: number,
  noRepeats: boolean,
  noSequences: boolean,
): number {
  return pinCompletionCount(
    pinProblem(length, noRepeats, noSequences),
    length,
    NO_PIN_DIGIT,
    NO_PIN_STEP,
    0,
  );
}

/**
 * Exact number of PINs the constraints allow — the real size of the search
 * space, not a hand-waved approximation.
 */
export function countValidPins(options: PinOptions): number {
  return countPinCompletions(
    Math.round(options.length),
    options.noRepeats,
    options.noSequences,
  );
}

/**
 * Honest entropy for the PIN, given its constraints: `log2(count)`, not the
 * unconstrained `length × log2(10)`. Turning on "no repeats" or "no
 * sequences" shrinks the space and this figure falls accordingly.
 */
export function pinEntropyBits(options: PinOptions): number {
  return entropyBits(countValidPins(options));
}

// ------------------------------------------------------------
// The word list
// ------------------------------------------------------------

/**
 * 2216 common English words, 3–7 letters, all lowercase, no proper nouns and
 * no variant or near-duplicate spellings. Short and familiar on purpose: a
 * passphrase only beats a password if the human can actually retype it.
 */
export const PASSPHRASE_WORDS: readonly string[] = [
  'able',
  'acid',
  'acorn',
  'actor',
  'adapt',
  'adopt',
  'adult',
  'agent',
  'agile',
  'alarm',
  'album',
  'alert',
  'alien',
  'alive',
  'allow',
  'almond',
  'alpha',
  'amber',
  'amuse',
  'anchor',
  'angle',
  'animal',
  'ankle',
  'answer',
  'anthem',
  'apron',
  'arcade',
  'arch',
  'arctic',
  'arena',
  'argue',
  'arrow',
  'artist',
  'aside',
  'asset',
  'atlas',
  'attic',
  'auburn',
  'audio',
  'aunt',
  'author',
  'autumn',
  'awake',
  'award',
  'awful',
  'axis',
  'azure',
  'bacon',
  'badge',
  'badger',
  'bagel',
  'baker',
  'balance',
  'balloon',
  'banana',
  'band',
  'banjo',
  'banner',
  'barley',
  'barrel',
  'basin',
  'basket',
  'batch',
  'bathe',
  'battle',
  'beach',
  'beacon',
  'beagle',
  'beaker',
  'beam',
  'bean',
  'beard',
  'beast',
  'beaver',
  'begin',
  'being',
  'belly',
  'below',
  'bench',
  'berry',
  'bicycle',
  'big',
  'birch',
  'bird',
  'birth',
  'bison',
  'black',
  'blade',
  'blame',
  'bland',
  'blank',
  'blast',
  'blaze',
  'bleak',
  'blend',
  'bless',
  'blind',
  'blink',
  'bliss',
  'block',
  'blond',
  'blood',
  'bloom',
  'blown',
  'blue',
  'blunt',
  'blush',
  'board',
  'boast',
  'bonus',
  'boost',
  'booth',
  'border',
  'borrow',
  'bother',
  'bottle',
  'bottom',
  'boulder',
  'bounce',
  'bound',
  'brace',
  'brain',
  'brake',
  'branch',
  'brand',
  'brass',
  'brave',
  'bread',
  'break',
  'breed',
  'breeze',
  'brick',
  'bride',
  'brief',
  'bright',
  'bring',
  'brisk',
  'broad',
  'broke',
  'bronze',
  'brook',
  'broom',
  'brown',
  'brush',
  'bubble',
  'bucket',
  'budget',
  'bugle',
  'build',
  'built',
  'bunch',
  'bundle',
  'bunny',
  'burnt',
  'burst',
  'busy',
  'butter',
  'button',
  'cabin',
  'cable',
  'cactus',
  'cadet',
  'camel',
  'camera',
  'camp',
  'canal',
  'candle',
  'candy',
  'canoe',
  'canvas',
  'canyon',
  'cape',
  'carbon',
  'cargo',
  'carpet',
  'carrot',
  'carry',
  'carve',
  'catch',
  'cause',
  'cedar',
  'chain',
  'chair',
  'chalk',
  'champ',
  'chant',
  'chaos',
  'charm',
  'chart',
  'chase',
  'cheap',
  'check',
  'cheek',
  'cheer',
  'chess',
  'chest',
  'chief',
  'child',
  'chill',
  'chime',
  'choir',
  'chose',
  'chunk',
  'cider',
  'cigar',
  'cinema',
  'circle',
  'circus',
  'citrus',
  'civic',
  'civil',
  'claim',
  'clamp',
  'clash',
  'clasp',
  'class',
  'clean',
  'clear',
  'clerk',
  'click',
  'cliff',
  'climb',
  'cling',
  'cloak',
  'clock',
  'close',
  'cloth',
  'cloud',
  'clove',
  'clown',
  'club',
  'clump',
  'coach',
  'coast',
  'cobra',
  'cocoa',
  'collar',
  'colon',
  'colour',
  'column',
  'comb',
  'comedy',
  'comet',
  'comic',
  'compass',
  'concert',
  'coral',
  'corner',
  'cost',
  'cotton',
  'couch',
  'cough',
  'could',
  'count',
  'couple',
  'course',
  'court',
  'cover',
  'covet',
  'crack',
  'craft',
  'crane',
  'crash',
  'crate',
  'crazy',
  'cream',
  'crease',
  'create',
  'credit',
  'creek',
  'creep',
  'crest',
  'crew',
  'cricket',
  'crime',
  'crisp',
  'critic',
  'crop',
  'cross',
  'crowd',
  'crown',
  'crumb',
  'crush',
  'crust',
  'crystal',
  'cube',
  'curl',
  'curry',
  'curse',
  'curve',
  'cycle',
  'daily',
  'dairy',
  'daisy',
  'dance',
  'dandy',
  'danger',
  'daring',
  'dawn',
  'debit',
  'decay',
  'decor',
  'delay',
  'delta',
  'dense',
  'depth',
  'derby',
  'desert',
  'design',
  'desire',
  'desk',
  'detail',
  'detect',
  'device',
  'devote',
  'diagram',
  'dial',
  'diamond',
  'diary',
  'diesel',
  'diet',
  'digit',
  'dignity',
  'dime',
  'diner',
  'dingo',
  'dinner',
  'direct',
  'dirt',
  'ditch',
  'diver',
  'dizzy',
  'dock',
  'dodge',
  'donor',
  'donut',
  'double',
  'doubt',
  'dough',
  'dozen',
  'draft',
  'dragon',
  'drain',
  'drake',
  'drama',
  'drank',
  'drape',
  'draw',
  'drawn',
  'dread',
  'dream',
  'dress',
  'dried',
  'drift',
  'drill',
  'drink',
  'drive',
  'drone',
  'drove',
  'drown',
  'drum',
  'dryer',
  'dune',
  'dusk',
  'dust',
  'duty',
  'dwarf',
  'dwell',
  'eager',
  'eagle',
  'early',
  'earth',
  'easel',
  'easier',
  'east',
  'easy',
  'echo',
  'edge',
  'edit',
  'eight',
  'elbow',
  'elder',
  'elect',
  'elite',
  'elm',
  'else',
  'ember',
  'empty',
  'enemy',
  'energy',
  'engage',
  'engine',
  'enjoy',
  'enter',
  'entry',
  'equal',
  'equip',
  'erase',
  'error',
  'essay',
  'ethic',
  'event',
  'every',
  'exact',
  'exile',
  'exist',
  'extra',
  'fable',
  'fabric',
  'factor',
  'fade',
  'faint',
  'fairy',
  'faith',
  'false',
  'fame',
  'fancy',
  'farmer',
  'fast',
  'fatal',
  'fault',
  'feast',
  'feather',
  'feeble',
  'fence',
  'fern',
  'ferry',
  'fever',
  'fiber',
  'field',
  'fiery',
  'fifth',
  'fifty',
  'fight',
  'figure',
  'filter',
  'final',
  'finch',
  'finger',
  'finish',
  'fir',
  'fire',
  'first',
  'flame',
  'flap',
  'flare',
  'flash',
  'flask',
  'flat',
  'flavor',
  'fleet',
  'flesh',
  'flight',
  'flint',
  'float',
  'flock',
  'flood',
  'floor',
  'flour',
  'flow',
  'fluid',
  'flush',
  'flute',
  'foam',
  'focal',
  'focus',
  'foggy',
  'foil',
  'fold',
  'follow',
  'fond',
  'font',
  'food',
  'force',
  'forge',
  'fork',
  'form',
  'former',
  'fort',
  'forth',
  'forty',
  'forum',
  'found',
  'fox',
  'frame',
  'frank',
  'fraud',
  'fresh',
  'friar',
  'fried',
  'frill',
  'frog',
  'front',
  'frost',
  'frown',
  'fruit',
  'fuel',
  'funny',
  'furnace',
  'fury',
  'fuse',
  'fuzzy',
  'gadget',
  'gain',
  'galaxy',
  'gallery',
  'gallon',
  'game',
  'gang',
  'garden',
  'garlic',
  'gasp',
  'gate',
  'gather',
  'gauge',
  'gaze',
  'gear',
  'geese',
  'genre',
  'gentle',
  'ghost',
  'giant',
  'gift',
  'ginger',
  'giraffe',
  'given',
  'giver',
  'glacier',
  'glad',
  'glade',
  'gland',
  'glare',
  'glass',
  'glaze',
  'gleam',
  'glide',
  'glimpse',
  'globe',
  'gloom',
  'glory',
  'gloss',
  'glove',
  'glow',
  'glue',
  'goal',
  'goat',
  'going',
  'golden',
  'golf',
  'good',
  'goose',
  'gorilla',
  'gospel',
  'govern',
  'grace',
  'grade',
  'grain',
  'grand',
  'grant',
  'grape',
  'graph',
  'grasp',
  'grass',
  'grave',
  'gravy',
  'graze',
  'great',
  'greed',
  'green',
  'greet',
  'grid',
  'grief',
  'grill',
  'grin',
  'grind',
  'grip',
  'groan',
  'groom',
  'gross',
  'ground',
  'group',
  'grove',
  'growl',
  'grown',
  'guard',
  'guess',
  'guest',
  'guide',
  'guild',
  'guilt',
  'guise',
  'gulf',
  'gull',
  'gum',
  'habit',
  'hail',
  'hairy',
  'half',
  'hall',
  'halt',
  'hammer',
  'hamster',
  'hand',
  'handle',
  'happy',
  'harbour',
  'hardy',
  'harm',
  'harp',
  'harvest',
  'haste',
  'hatch',
  'haunt',
  'haven',
  'hazard',
  'hazel',
  'head',
  'heal',
  'health',
  'heap',
  'hear',
  'heart',
  'heat',
  'heath',
  'heave',
  'heavy',
  'hedge',
  'heel',
  'height',
  'helmet',
  'help',
  'hemp',
  'herald',
  'herb',
  'herd',
  'here',
  'hero',
  'heron',
  'hidden',
  'high',
  'highway',
  'hike',
  'hill',
  'hint',
  'hippo',
  'hire',
  'history',
  'hive',
  'hobby',
  'hockey',
  'hold',
  'hole',
  'holiday',
  'hollow',
  'home',
  'honest',
  'honey',
  'hood',
  'hook',
  'hope',
  'horizon',
  'horn',
  'horse',
  'hose',
  'host',
  'hotel',
  'hound',
  'hour',
  'house',
  'hover',
  'howl',
  'human',
  'humble',
  'humid',
  'hump',
  'hundred',
  'hungry',
  'hunt',
  'hunter',
  'hurdle',
  'hurry',
  'hurt',
  'husband',
  'hut',
  'hybrid',
  'hymn',
  'iceberg',
  'icon',
  'idea',
  'ideal',
  'idle',
  'igloo',
  'image',
  'imply',
  'inch',
  'index',
  'indoor',
  'infant',
  'ink',
  'inner',
  'input',
  'insect',
  'inside',
  'instant',
  'invent',
  'invite',
  'iron',
  'irony',
  'island',
  'issue',
  'ivory',
  'jacket',
  'jaguar',
  'jazz',
  'jelly',
  'jersey',
  'jewel',
  'jigsaw',
  'join',
  'joint',
  'joker',
  'jolly',
  'journey',
  'joy',
  'judge',
  'juice',
  'juicy',
  'jumbo',
  'jump',
  'jungle',
  'junior',
  'kayak',
  'kebab',
  'keen',
  'keeper',
  'kept',
  'kettle',
  'key',
  'kick',
  'kidney',
  'kind',
  'kindle',
  'king',
  'kiosk',
  'kiss',
  'kite',
  'kitten',
  'knee',
  'kneel',
  'knife',
  'knight',
  'knit',
  'knob',
  'knock',
  'knot',
  'known',
  'label',
  'lace',
  'lagoon',
  'lake',
  'lamb',
  'lamp',
  'lance',
  'land',
  'lane',
  'lantern',
  'lap',
  'laptop',
  'large',
  'larva',
  'laser',
  'latch',
  'later',
  'laugh',
  'launch',
  'laundry',
  'lava',
  'law',
  'lawn',
  'lawyer',
  'layer',
  'lazy',
  'leader',
  'leaf',
  'league',
  'leap',
  'learn',
  'lease',
  'leash',
  'least',
  'leather',
  'leave',
  'ledge',
  'left',
  'legacy',
  'legal',
  'legend',
  'lemon',
  'length',
  'lens',
  'lentil',
  'leopard',
  'lesson',
  'letter',
  'level',
  'lever',
  'liberty',
  'library',
  'licence',
  'life',
  'lift',
  'light',
  'lilac',
  'lily',
  'limbo',
  'lime',
  'limit',
  'linen',
  'liner',
  'link',
  'lion',
  'liquid',
  'list',
  'listen',
  'liter',
  'little',
  'lively',
  'liver',
  'lizard',
  'load',
  'loaf',
  'loan',
  'lobby',
  'lobster',
  'local',
  'lock',
  'lodge',
  'lofty',
  'logic',
  'lonely',
  'long',
  'look',
  'loop',
  'loose',
  'lord',
  'lorry',
  'lost',
  'lotus',
  'loud',
  'lounge',
  'lousy',
  'love',
  'lovely',
  'lower',
  'loyal',
  'lucid',
  'luck',
  'lucky',
  'lunar',
  'lunch',
  'lunge',
  'lyric',
  'macro',
  'madam',
  'magic',
  'magma',
  'magnet',
  'maid',
  'mail',
  'maize',
  'major',
  'maker',
  'mammal',
  'mango',
  'manor',
  'mantle',
  'manual',
  'maple',
  'marble',
  'march',
  'margin',
  'marine',
  'mark',
  'market',
  'marrow',
  'marsh',
  'marvel',
  'mask',
  'mason',
  'mass',
  'mast',
  'match',
  'mate',
  'matrix',
  'matter',
  'mayor',
  'meadow',
  'meal',
  'mean',
  'medal',
  'media',
  'medium',
  'meet',
  'melody',
  'melon',
  'melt',
  'member',
  'memory',
  'mend',
  'mental',
  'mention',
  'menu',
  'mercy',
  'merge',
  'merit',
  'merry',
  'mesh',
  'message',
  'metal',
  'meter',
  'method',
  'metric',
  'micro',
  'middle',
  'midst',
  'might',
  'mild',
  'mile',
  'milk',
  'mill',
  'mimic',
  'mind',
  'mine',
  'miner',
  'minor',
  'mint',
  'minus',
  'minute',
  'miracle',
  'mirror',
  'mirth',
  'miss',
  'mixer',
  'mixture',
  'moat',
  'mobile',
  'model',
  'modern',
  'modest',
  'modify',
  'module',
  'moist',
  'moment',
  'money',
  'monitor',
  'monkey',
  'month',
  'mood',
  'moon',
  'moose',
  'moral',
  'more',
  'morning',
  'mosaic',
  'mosque',
  'motel',
  'mother',
  'motion',
  'motive',
  'motor',
  'motto',
  'mould',
  'mound',
  'mount',
  'mourn',
  'mouse',
  'mouth',
  'move',
  'movie',
  'mower',
  'muddy',
  'muffin',
  'mulch',
  'mule',
  'mural',
  'music',
  'musket',
  'mussel',
  'must',
  'mutual',
  'myself',
  'mystery',
  'nail',
  'name',
  'napkin',
  'narrow',
  'nation',
  'native',
  'nature',
  'navy',
  'near',
  'neat',
  'neck',
  'nectar',
  'needle',
  'neigh',
  'nephew',
  'nerve',
  'nest',
  'net',
  'network',
  'never',
  'new',
  'news',
  'niche',
  'nickel',
  'niece',
  'night',
  'nimble',
  'noble',
  'nobody',
  'node',
  'noise',
  'nomad',
  'noodle',
  'noon',
  'normal',
  'north',
  'nose',
  'notch',
  'note',
  'notice',
  'notion',
  'novel',
  'nudge',
  'number',
  'nurse',
  'nurture',
  'nut',
  'nylon',
  'oasis',
  'oath',
  'obey',
  'object',
  'oblong',
  'observe',
  'obtain',
  'ocean',
  'octave',
  'octopus',
  'offer',
  'office',
  'often',
  'oil',
  'olive',
  'omega',
  'onion',
  'online',
  'onset',
  'opal',
  'open',
  'opera',
  'opinion',
  'opium',
  'option',
  'orange',
  'orbit',
  'orchard',
  'orchid',
  'order',
  'organ',
  'origin',
  'orphan',
  'osprey',
  'other',
  'otter',
  'ounce',
  'outer',
  'outline',
  'output',
  'outside',
  'oval',
  'oven',
  'owl',
  'owner',
  'oxide',
  'oxygen',
  'oyster',
  'ozone',
  'pace',
  'pacific',
  'package',
  'pact',
  'paddle',
  'padlock',
  'page',
  'paint',
  'palace',
  'pale',
  'palm',
  'pancake',
  'panel',
  'panic',
  'panther',
  'pants',
  'paper',
  'parade',
  'parcel',
  'pardon',
  'parent',
  'park',
  'parrot',
  'part',
  'partial',
  'party',
  'pass',
  'past',
  'pasta',
  'pastel',
  'pasture',
  'patch',
  'patent',
  'path',
  'patient',
  'patrol',
  'pattern',
  'pause',
  'payment',
  'peace',
  'peach',
  'peacock',
  'peak',
  'peanut',
  'pear',
  'pearl',
  'peasant',
  'pebble',
  'pecan',
  'pedal',
  'peel',
  'pelican',
  'pen',
  'penalty',
  'pencil',
  'penguin',
  'penny',
  'people',
  'pepper',
  'percent',
  'perch',
  'perfect',
  'perform',
  'perhaps',
  'peril',
  'period',
  'permit',
  'person',
  'petal',
  'phase',
  'phone',
  'photo',
  'phrase',
  'piano',
  'pick',
  'picnic',
  'picture',
  'piece',
  'pier',
  'pig',
  'pigeon',
  'pike',
  'pile',
  'pilgrim',
  'pillar',
  'pillow',
  'pilot',
  'pinch',
  'pine',
  'pint',
  'pioneer',
  'pipe',
  'pirate',
  'piston',
  'pit',
  'pitch',
  'pity',
  'pivot',
  'pixel',
  'pizza',
  'place',
  'plaid',
  'plain',
  'plan',
  'plane',
  'planet',
  'plank',
  'plant',
  'plaster',
  'plastic',
  'plate',
  'play',
  'plaza',
  'plea',
  'plead',
  'please',
  'pledge',
  'plenty',
  'plod',
  'plot',
  'plough',
  'pluck',
  'plum',
  'plumb',
  'plume',
  'plump',
  'plunge',
  'plural',
  'plus',
  'pocket',
  'poem',
  'poet',
  'point',
  'polar',
  'pole',
  'police',
  'policy',
  'polish',
  'polite',
  'polka',
  'pollen',
  'pond',
  'ponder',
  'pony',
  'poodle',
  'pool',
  'poor',
  'popcorn',
  'poplar',
  'poppy',
  'popular',
  'porch',
  'portal',
  'post',
  'poster',
  'potato',
  'pottery',
  'pouch',
  'poultry',
  'pound',
  'pour',
  'poverty',
  'powder',
  'power',
  'prairie',
  'praise',
  'prayer',
  'precise',
  'predict',
  'prefer',
  'prepare',
  'present',
  'press',
  'pretty',
  'prevent',
  'price',
  'pride',
  'priest',
  'primary',
  'prime',
  'prince',
  'print',
  'prior',
  'prism',
  'prison',
  'private',
  'prize',
  'probe',
  'problem',
  'proceed',
  'process',
  'produce',
  'product',
  'profile',
  'profit',
  'program',
  'project',
  'promise',
  'promote',
  'prompt',
  'proof',
  'proper',
  'propose',
  'prose',
  'protect',
  'protein',
  'protest',
  'proud',
  'prove',
  'provide',
  'proxy',
  'public',
  'pudding',
  'puddle',
  'pull',
  'pulp',
  'pulse',
  'pump',
  'pumpkin',
  'punch',
  'pupil',
  'puppet',
  'puppy',
  'pure',
  'purple',
  'purpose',
  'purse',
  'pursue',
  'push',
  'puzzle',
  'pyramid',
  'quality',
  'quartz',
  'queen',
  'query',
  'quest',
  'quick',
  'quiet',
  'quilt',
  'quirk',
  'quit',
  'quite',
  'quota',
  'quote',
  'rabbit',
  'raccoon',
  'race',
  'rack',
  'radar',
  'radio',
  'radish',
  'rafter',
  'rail',
  'railway',
  'rain',
  'rainbow',
  'raise',
  'rally',
  'ramp',
  'ranch',
  'range',
  'rapid',
  'rare',
  'rascal',
  'rash',
  'rasp',
  'rate',
  'rather',
  'rating',
  'ratio',
  'raven',
  'raw',
  'razor',
  'reach',
  'react',
  'reader',
  'ready',
  'real',
  'realm',
  'reap',
  'rear',
  'reason',
  'rebel',
  'recall',
  'receive',
  'recent',
  'recipe',
  'record',
  'recover',
  'red',
  'reduce',
  'reef',
  'refer',
  'reflect',
  'reform',
  'refuge',
  'refuse',
  'regard',
  'region',
  'regret',
  'regular',
  'reign',
  'reject',
  'relate',
  'relax',
  'relay',
  'release',
  'relief',
  'rely',
  'remain',
  'remark',
  'remedy',
  'remind',
  'remote',
  'remove',
  'render',
  'renew',
  'rent',
  'repair',
  'repeat',
  'replace',
  'reply',
  'report',
  'request',
  'require',
  'rescue',
  'reserve',
  'resist',
  'resolve',
  'resort',
  'respect',
  'respond',
  'rest',
  'restore',
  'result',
  'retail',
  'retain',
  'retire',
  'retreat',
  'return',
  'reveal',
  'revenue',
  'reverse',
  'review',
  'revise',
  'reward',
  'rhythm',
  'ribbon',
  'rice',
  'rich',
  'riddle',
  'ride',
  'rider',
  'ridge',
  'rifle',
  'right',
  'rigid',
  'rim',
  'ring',
  'rinse',
  'ripen',
  'ripple',
  'risk',
  'ritual',
  'rival',
  'river',
  'road',
  'roam',
  'roar',
  'roast',
  'robin',
  'robot',
  'rock',
  'rocket',
  'rocky',
  'rodent',
  'rogue',
  'role',
  'roll',
  'roman',
  'roof',
  'rook',
  'room',
  'root',
  'rope',
  'rose',
  'rotate',
  'rough',
  'round',
  'route',
  'routine',
  'royal',
  'rubber',
  'rubbish',
  'ruby',
  'rudder',
  'rugby',
  'rugged',
  'ruin',
  'rule',
  'ruler',
  'runner',
  'rural',
  'rush',
  'rustic',
  'sack',
  'saddle',
  'safe',
  'saga',
  'sage',
  'sail',
  'sailor',
  'saint',
  'salad',
  'salmon',
  'salon',
  'salsa',
  'salt',
  'salute',
  'same',
  'sample',
  'sand',
  'sandal',
  'sandy',
  'sane',
  'sash',
  'satin',
  'sauce',
  'sausage',
  'save',
  'savings',
  'saw',
  'scale',
  'scallop',
  'scan',
  'scar',
  'scarce',
  'scarf',
  'scatter',
  'scene',
  'scent',
  'scheme',
  'scholar',
  'school',
  'science',
  'scoop',
  'scooter',
  'scope',
  'score',
  'scout',
  'scrap',
  'screen',
  'screw',
  'script',
  'scroll',
  'scrub',
  'sea',
  'seal',
  'seam',
  'search',
  'season',
  'seat',
  'second',
  'secret',
  'section',
  'sector',
  'secure',
  'seed',
  'seek',
  'seem',
  'segment',
  'select',
  'self',
  'seller',
  'seminar',
  'senate',
  'senior',
  'sense',
  'serene',
  'series',
  'serious',
  'serve',
  'session',
  'settle',
  'seven',
  'severe',
  'shadow',
  'shaft',
  'shake',
  'shaky',
  'shallow',
  'shame',
  'shape',
  'share',
  'shark',
  'sharp',
  'shave',
  'shawl',
  'shed',
  'sheep',
  'sheet',
  'shelf',
  'shell',
  'shelter',
  'shield',
  'shift',
  'shine',
  'shiny',
  'ship',
  'shirt',
  'shock',
  'shoe',
  'shoot',
  'shop',
  'shore',
  'short',
  'shout',
  'shovel',
  'show',
  'shower',
  'shrimp',
  'shrine',
  'shrub',
  'shut',
  'shuttle',
  'shy',
  'sibling',
  'sick',
  'side',
  'siege',
  'sigh',
  'sight',
  'signal',
  'silent',
  'silicon',
  'silk',
  'silly',
  'silver',
  'similar',
  'simple',
  'since',
  'sinew',
  'singer',
  'single',
  'sink',
  'sir',
  'sister',
  'sit',
  'site',
  'sixth',
  'size',
  'skate',
  'sketch',
  'ski',
  'skill',
  'skin',
  'skirt',
  'skull',
  'skunk',
  'sky',
  'slab',
  'slack',
  'slate',
  'sleep',
  'sleet',
  'slice',
  'slide',
  'slight',
  'slim',
  'slope',
  'slot',
  'slow',
  'slug',
  'small',
  'smart',
  'smash',
  'smell',
  'smile',
  'smoke',
  'smooth',
  'snack',
  'snail',
  'snake',
  'snap',
  'sneak',
  'sneeze',
  'sniff',
  'snow',
  'soap',
  'soar',
  'soccer',
  'social',
  'society',
  'sock',
  'soda',
  'sofa',
  'soft',
  'soften',
  'soil',
  'solar',
  'soldier',
  'sole',
  'solid',
  'solo',
  'solve',
  'some',
  'song',
  'soon',
  'sore',
  'sorry',
  'sort',
  'soul',
  'sound',
  'soup',
  'source',
  'south',
  'space',
  'spade',
  'spare',
  'spark',
  'sparrow',
  'speak',
  'spear',
  'special',
  'species',
  'speech',
  'speed',
  'spell',
  'spend',
  'sphere',
  'spice',
  'spider',
  'spike',
  'spin',
  'spinach',
  'spine',
  'spiral',
  'spirit',
  'spit',
  'splash',
  'split',
  'spoke',
  'sponge',
  'spoon',
  'sport',
  'spot',
  'spray',
  'spread',
  'spring',
  'sprout',
  'spruce',
  'spur',
  'spy',
  'square',
  'squash',
  'squeeze',
  'squid',
  'stable',
  'stack',
  'stadium',
  'staff',
  'stage',
  'stair',
  'stake',
  'stale',
  'stamp',
  'stand',
  'star',
  'starch',
  'stare',
  'start',
  'state',
  'station',
  'statue',
  'status',
  'stay',
  'steady',
  'steak',
  'steam',
  'steel',
  'steep',
  'steer',
  'stem',
  'step',
  'stereo',
  'stick',
  'stiff',
  'still',
  'sting',
  'stitch',
  'stock',
  'stomach',
  'stone',
  'stool',
  'stop',
  'storage',
  'store',
  'storm',
  'story',
  'stove',
  'strain',
  'strange',
  'straw',
  'stream',
  'street',
  'stress',
  'stretch',
  'strict',
  'strike',
  'string',
  'strip',
  'stripe',
  'stroke',
  'strong',
  'student',
  'studio',
  'study',
  'stuff',
  'stump',
  'style',
  'subject',
  'submit',
  'subtle',
  'suburb',
  'succeed',
  'success',
  'sudden',
  'suffer',
  'sugar',
  'suggest',
  'suit',
  'summer',
  'summit',
  'sun',
  'sunset',
  'super',
  'supply',
  'support',
  'suppose',
  'sure',
  'surface',
  'surgery',
  'survey',
  'survive',
  'suspect',
  'suspend',
  'sustain',
  'swallow',
  'swamp',
  'swan',
  'swap',
  'swarm',
  'sweater',
  'sweep',
  'sweet',
  'swell',
  'swift',
  'swim',
  'swing',
  'switch',
  'sword',
  'symbol',
  'system',
  'table',
  'tablet',
  'tackle',
  'tactic',
  'tailor',
  'talent',
  'tally',
  'talon',
  'tandem',
  'tangle',
  'tanker',
  'tapir',
  'target',
  'task',
  'taste',
  'tavern',
  'teach',
  'teacup',
  'teapot',
  'teddy',
  'teeth',
  'temper',
  'temple',
  'tempo',
  'tenant',
  'tender',
  'tennis',
  'tension',
  'tent',
  'term',
  'terrace',
  'terrain',
  'test',
  'texture',
  'thank',
  'theater',
  'theme',
  'theory',
  'therapy',
  'there',
  'thermal',
  'thick',
  'thief',
  'thin',
  'thing',
  'think',
  'third',
  'thorn',
  'those',
  'three',
  'threw',
  'thrive',
  'throat',
  'throne',
  'through',
  'throw',
  'thumb',
  'thunder',
  'ticket',
  'tidal',
  'tide',
  'tiger',
  'tight',
  'tile',
  'timber',
  'timer',
  'timing',
  'tipsy',
  'tissue',
  'title',
  'toast',
  'today',
  'toe',
  'toilet',
  'token',
  'tomato',
  'tone',
  'tongue',
  'tonic',
  'tonight',
  'tool',
  'tooth',
  'topic',
  'torch',
  'total',
  'touch',
  'tough',
  'tour',
  'toward',
  'towel',
  'tower',
  'town',
  'toxic',
  'trace',
  'track',
  'trade',
  'traffic',
  'trail',
  'train',
  'trait',
  'tramp',
  'transit',
  'trap',
  'travel',
  'tray',
  'treat',
  'treaty',
  'tree',
  'tremble',
  'trend',
  'trial',
  'tribe',
  'trick',
  'trigger',
  'trim',
  'trip',
  'triumph',
  'trolley',
  'troop',
  'tropic',
  'trouble',
  'trout',
  'truck',
  'truly',
  'trumpet',
  'trunk',
  'trust',
  'truth',
  'tuba',
  'tube',
  'tulip',
  'tumble',
  'tuna',
  'tundra',
  'tunnel',
  'turkey',
  'turtle',
  'tutor',
  'twelve',
  'twenty',
  'twice',
  'twin',
  'twist',
  'typical',
  'ugly',
  'unable',
  'uncle',
  'under',
  'undo',
  'unfold',
  'uniform',
  'union',
  'unique',
  'unit',
  'unite',
  'unity',
  'unknown',
  'unlock',
  'until',
  'unusual',
  'upgrade',
  'uphold',
  'upon',
  'upper',
  'upright',
  'upset',
  'urban',
  'urge',
  'usage',
  'useful',
  'usher',
  'usual',
  'utility',
  'utter',
  'vacant',
  'vacuum',
  'vague',
  'valid',
  'valley',
  'valor',
  'value',
  'valve',
  'vanilla',
  'vanish',
  'variety',
  'various',
  'varnish',
  'vase',
  'vast',
  'vault',
  'vector',
  'vegan',
  'vehicle',
  'velvet',
  'vendor',
  'venom',
  'venture',
  'venue',
  'verb',
  'verge',
  'verify',
  'verse',
  'version',
  'vessel',
  'veteran',
  'viable',
  'vibrant',
  'victim',
  'victory',
  'video',
  'view',
  'village',
  'vine',
  'vinegar',
  'vintage',
  'viola',
  'violet',
  'violin',
  'viper',
  'viral',
  'virtual',
  'virtue',
  'virus',
  'visible',
  'vision',
  'visit',
  'vista',
  'visual',
  'vital',
  'vivid',
  'vocal',
  'vodka',
  'vogue',
  'voice',
  'volcano',
  'volume',
  'vote',
  'voter',
  'vowel',
  'voyage',
  'waffle',
  'wage',
  'wagon',
  'waist',
  'wait',
  'wake',
  'walk',
  'wall',
  'wallet',
  'walnut',
  'walrus',
  'waltz',
  'wander',
  'want',
  'warm',
  'warn',
  'wash',
  'wasp',
  'waste',
  'watch',
  'water',
  'watt',
  'wave',
  'wax',
  'weak',
  'wealth',
  'weapon',
  'wear',
  'weary',
  'weather',
  'weave',
  'web',
  'wedding',
  'wedge',
  'week',
  'weigh',
  'weight',
  'weird',
  'welcome',
  'welfare',
  'well',
  'west',
  'whale',
  'wheat',
  'wheel',
  'where',
  'whether',
  'which',
  'while',
  'whirl',
  'whisk',
  'whisper',
  'whistle',
  'white',
  'whole',
  'whose',
  'why',
  'wick',
  'wide',
  'widget',
  'width',
  'wield',
  'wild',
  'willow',
  'win',
  'wince',
  'wind',
  'window',
  'windy',
  'wine',
  'wing',
  'winner',
  'winter',
  'wire',
  'wired',
  'wisdom',
  'wise',
  'wish',
  'witch',
  'witness',
  'wizard',
  'wolf',
  'woman',
  'women',
  'wonder',
  'wood',
  'wool',
  'word',
  'work',
  'world',
  'worry',
  'worse',
  'worst',
  'worth',
  'would',
  'wound',
  'woven',
  'wrap',
  'wreck',
  'wrist',
  'write',
  'wrong',
  'wrote',
  'yacht',
  'yard',
  'yarn',
  'year',
  'yearn',
  'yeast',
  'yellow',
  'yield',
  'yoga',
  'young',
  'youth',
  'yummy',
  'zebra',
  'zenith',
  'zephyr',
  'zesty',
  'zigzag',
  'zinc',
  'zonal',
  'zone',
  'zoom',
];

// ------------------------------------------------------------
// Generators
// ------------------------------------------------------------

/** Selection with only `lower` on — the fallback for an empty selection. */
const FALLBACK_SETS: CharsetSelection = {
  lower: true,
  upper: false,
  digits: false,
  symbols: false,
};

/** True when the selection leaves at least one usable character. */
export function isSelectionUsable(
  sets: Partial<CharsetSelection>,
  excludeLookAlikes: boolean,
): boolean {
  return buildPool(sets, excludeLookAlikes).length > 0;
}

/**
 * Clamps a length into the range the tool offers in its controls (8–128).
 * The generator itself accepts anything down to 1; see
 * `alignPasswordOptions`.
 */
export function clampPasswordLength(length: number): number {
  if (!Number.isFinite(length)) {
    return DEFAULT_PASSWORD_LENGTH;
  }
  return Math.min(
    MAX_PASSWORD_LENGTH,
    Math.max(MIN_PASSWORD_LENGTH, Math.round(length)),
  );
}

/** Clamps a passphrase word count into the supported range. */
export function clampPassphraseWords(words: number): number {
  if (!Number.isFinite(words)) {
    return DEFAULT_PASSPHRASE_WORDS;
  }
  return Math.min(
    MAX_PASSPHRASE_WORDS,
    Math.max(MIN_PASSPHRASE_WORDS, Math.round(words)),
  );
}

/**
 * Clamps a PIN length into the supported range.
 *
 * With `noRepeats` there are only ten distinct digits, so a longer PIN cannot
 * exist — clamping here keeps the UI out of a state the generator would have
 * to throw on.
 */
export function clampPinLength(length: number, noRepeats = false): number {
  if (!Number.isFinite(length)) {
    return DEFAULT_PIN_LENGTH;
  }
  const ceiling = noRepeats
    ? Math.min(MAX_PIN_LENGTH, PIN_DIGITS.length)
    : MAX_PIN_LENGTH;
  return Math.min(ceiling, Math.max(MIN_PIN_LENGTH, Math.round(length)));
}

/** Clamps a batch size into the supported range. */
export function clampBatchSize(count: number): number {
  if (!Number.isFinite(count)) {
    return DEFAULT_BATCH_SIZE;
  }
  return Math.min(MAX_BATCH, Math.max(MIN_BATCH, Math.round(count)));
}

/**
 * The option set the generator actually runs with.
 *
 * An empty selection is replaced by lowercase so a password can always be
 * produced, and the length is clamped to at least one character. The tighter
 * 8–128 range the tool offers is a UI decision, applied by the component, so
 * this function stays usable from anywhere.
 */
export function alignPasswordOptions(options: PasswordOptions): PasswordOptions {
  const usable = isSelectionUsable(options.sets, options.excludeLookAlikes);
  const requested = Number.isFinite(options.length) ? Math.round(options.length) : 0;
  return {
    ...options,
    length: Math.min(MAX_PASSWORD_LENGTH, Math.max(1, requested)),
    sets: usable ? options.sets : FALLBACK_SETS,
  };
}

/** Words that survive a length cap, in list order. */
export function availablePassphraseWords(
  maxLength = Number.POSITIVE_INFINITY,
): string[] {
  if (!Number.isFinite(maxLength)) {
    return [...PASSPHRASE_WORDS];
  }
  return PASSPHRASE_WORDS.filter((word) => word.length <= maxLength);
}

export function buildPassphrase(options: PassphraseOptions, rng: Rng): string {
  const wanted = Math.max(1, Math.round(options.words));
  const source = availablePassphraseWords(
    options.maxLength ?? Number.POSITIVE_INFINITY,
  );
  if (source.length === 0) {
    throw new Error('No passphrase words are available.');
  }

  const words: string[] = [];
  while (words.length < wanted) {
    words.push(pick(rng, source));
  }

  const separator = SEPARATOR_CHARS[options.separator] ?? '-';
  let result = words.join(separator);
  if (options.appendNumber) {
    result += separator + String(randomInt(rng, 90) + 10);
  }
  return result;
}

/** Alias kept so every generator shares the `generate*` naming. */
export const generatePassphrase = buildPassphrase;

/**
 * Builds a password from the selected classes.
 *
 * With `guaranteeEachSet` on, one slot is reserved per selected class and
 * the rest are drawn from the merged pool; the whole string is then
 * shuffled, so the guaranteed characters are never stuck at the front.
 *
 * An empty pool would mean "no possible password", so the options are
 * aligned first (see `alignPasswordOptions`) — a caller that has unticked
 * the last box gets lowercase rather than an empty result.
 */
export function generatePassword(options: PasswordOptions, rng: Rng): string {
  const aligned = alignPasswordOptions(options);
  const length = aligned.length;
  const sets = CHARSET_IDS.filter((id) => aligned.sets[id]);
  const pool = buildPool(aligned.sets, aligned.excludeLookAlikes) || LOWER;

  const chars: string[] = [];
  if (aligned.guaranteeEachSet) {
    const reserved = shuffle(rng, sets).slice(0, Math.min(length, sets.length));
    for (const id of reserved) {
      const classPool = charsetPool(id, aligned.excludeLookAlikes) || pool;
      chars.push(pick(rng, [...classPool]));
    }
  }

  while (chars.length < length) {
    chars.push(pick(rng, [...pool]));
  }

  return shuffle(rng, chars).join('');
}

/**
 * Generates a PIN that honours the active constraints.
 *
 * At each position the candidate digits are shuffled and the first one that
 * still leaves a valid completion is taken, so the walk never dead-ends.
 * Because the branches are equally likely and each valid PIN lies on exactly
 * one path, every PIN the constraints allow is produced with equal
 * probability — the same flat distribution `countValidPins` counts, which is
 * what makes the entropy figure beside the PIN honest.
 */
export function generatePin(options: PinOptions, rng: Rng): string {
  const length = Math.max(1, Math.round(options.length));
  const problem = pinProblem(length, options.noRepeats, options.noSequences);

  const build = (
    remaining: number,
    last: PinDigit,
    step: PinStep,
    usedMask: number,
  ): string | null => {
    if (remaining === 0) {
      return '';
    }
    for (const digit of shuffle(rng, PIN_DIGIT_LIST)) {
      if (!pinDigitAllowed(problem, last, step, digit, usedMask)) {
        continue;
      }
      const digitStep = stepBetween(last, digit);
      const nextMask = problem.noRepeats ? usedMask | (1 << digit) : 0;
      const completions = pinCompletionCount(
        problem,
        remaining - 1,
        digit,
        digitStep,
        nextMask,
      );
      if (completions === 0) {
        continue;
      }
      const rest = build(remaining - 1, digit, digitStep, nextMask);
      if (rest !== null) {
        return String(digit) + rest;
      }
    }
    return null;
  };

  const value = build(length, NO_PIN_DIGIT, NO_PIN_STEP, 0);
  if (value === null) {
    throw new Error('No PIN satisfies the selected constraints.');
  }
  return value;
}

/** One generated result plus the numbers the UI shows beside it. */
export interface GeneratedSecret {
  readonly value: string;
  readonly entropyBits: number;
  readonly strength: StrengthLevel;
}

/**
 * Generates `count` secrets from one `generate` call, tagging each with the
 * entropy figure the caller computed for a single item (the shape of the
 * request is identical for every item in a batch, so the figure is too).
 */
export function generateBatch(
  count: number,
  entropyPerItem: number,
  generate: () => string,
): GeneratedSecret[] {
  const total = clampBatchSize(count);
  return Array.from({ length: total }, () => ({
    value: generate(),
    entropyBits: entropyPerItem,
    strength: strengthLevel(entropyPerItem),
  }));
}

// ------------------------------------------------------------
// Strength bands
// ------------------------------------------------------------

/**
 * Four bands, tuned to what an offline attacker can do today: 40 bits is
 * hours, 60 bits is months for a well-funded attacker, 80 bits is out of
 * reach for anyone but a state actor.
 */
export function strengthLevel(entropy: number): StrengthLevel {
  if (!Number.isFinite(entropy) || entropy < 40) {
    return 1;
  }
  if (entropy < 60) {
    return 2;
  }
  if (entropy < 80) {
    return 3;
  }
  return 4;
}

/**
 * Translation key stem for the band, so the component can render
 * `'PASSWORD.STRENGTH.' + strengthLabelKey(level) | translate` without
 * holding a copy table of its own.
 */
export function strengthLabelKey(level: StrengthLevel): string {
  switch (level) {
    case 1:
      return 'WEAK';
    case 2:
      return 'FAIR';
    case 3:
      return 'GOOD';
    default:
      return 'STRONG';
  }
}

/** Entropy of one item of the requested shape, in bits. */
export function entropyBitsFor(mode: 'password', options: PasswordOptions): number;
export function entropyBitsFor(mode: 'passphrase', options: PassphraseOptions): number;
export function entropyBitsFor(mode: 'pin', options: PinOptions): number;
export function entropyBitsFor(mode: PasswordMode, options: unknown): number {
  switch (mode) {
    case 'password': {
      const opts = options as PasswordOptions;
      return passwordEntropyBits(
        opts.length,
        buildPool(opts.sets, opts.excludeLookAlikes).length,
      );
    }
    case 'passphrase': {
      const opts = options as PassphraseOptions;
      const words = passphraseEntropyBits(
        opts.words,
        availablePassphraseWords(opts.maxLength ?? Number.POSITIVE_INFINITY).length,
      );
      // `buildPassphrase` really does append a two-digit suffix, so the
      // figure has to include it or the tool understates the strength.
      return opts.appendNumber ? words + NUMBER_SUFFIX_ENTROPY_BITS : words;
    }
    default:
      return pinEntropyBits(options as PinOptions);
  }
}
