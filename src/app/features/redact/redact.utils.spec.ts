import { describe, expect, it } from 'vitest';

import {
  DEFAULT_REDACTION_OPTIONS,
  MAX_REDACT_INPUT,
  REDACTION_CATEGORIES,
  REDACTION_TOKENS,
  isValidLuhn,
  redactText,
} from './redact.utils';
import type { RedactionCounts, RedactionOptions } from './redact.utils';

const ZERO: RedactionCounts = { email: 0, phone: 0, card: 0, abn: 0, ipv4: 0 };

/** Options with exactly the listed categories switched on. */
function switchedOn(...enabled: (keyof RedactionOptions)[]): RedactionOptions {
  return {
    email: enabled.includes('email'),
    phone: enabled.includes('phone'),
    card: enabled.includes('card'),
    abn: enabled.includes('abn'),
    ipv4: enabled.includes('ipv4'),
  };
}

describe('defaults and result shape', () => {
  it('turns every category on by default, in the documented order', () => {
    expect(REDACTION_CATEGORIES).toEqual(['email', 'phone', 'card', 'abn', 'ipv4']);
    expect(DEFAULT_REDACTION_OPTIONS).toEqual({
      email: true,
      phone: true,
      card: true,
      abn: true,
      ipv4: true,
    });
    expect(REDACTION_TOKENS).toEqual({
      email: 'EMAIL',
      phone: 'PHONE',
      card: 'CARD',
      abn: 'ABN',
      ipv4: 'IP',
    });
  });

  it('accepts an empty input', () => {
    expect(redactText('')).toEqual({
      text: '',
      counts: ZERO,
      total: 0,
      tooLong: false,
    });
  });

  it('leaves whitespace-only input alone', () => {
    const text = '  \n\t \r\n ';
    const result = redactText(text);
    expect(result.text).toBe(text);
    expect(result.counts).toEqual(ZERO);
    expect(result.total).toBe(0);
    expect(result.tooLong).toBe(false);
  });

  it('uses every category when options are omitted', () => {
    expect(redactText('a@b.co').text).toBe('[EMAIL_1]');
  });
});

describe('email addresses', () => {
  it('replaces common address shapes and numbers them in order', () => {
    const result = redactText(
      'first.last+tag@sub.example.com.au and USER@EXAMPLE.COM or <name@example.org>.',
    );
    expect(result.text).toBe('[EMAIL_1] and [EMAIL_2] or <[EMAIL_3]>.');
    expect(result.counts).toEqual({ ...ZERO, email: 3 });
    expect(result.total).toBe(3);
  });

  it('leaves address-like words that are not email addresses alone', () => {
    const input = 'not-an-email@ @example.com user@localhost a@b.c';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });

  it('does not half-scrub addresses with a non-ASCII local part', () => {
    const input = 'josé@example.com and üser@example.com';
    expect(redactText(input).text).toBe(input);
    expect(redactText(input).total).toBe(0);
  });

  it('keeps a sentence-ending full stop outside the placeholder', () => {
    expect(redactText('Write to hello@example.com.').text).toBe('Write to [EMAIL_1].');
  });
});

describe('phone numbers', () => {
  const AU_MOBILES = [
    '0412345678',
    '0412 345 678',
    '0412-345-678',
    '0412.345.678',
    '04 1234 5678',
    '0412 345678',
    '(04) 1234 5678',
  ];
  const AU_LANDLINES = [
    '0298765432',
    '02 9876 5432',
    '02-9876-5432',
    '02.9876.5432',
    '(02) 9876 5432',
    '03 5555 1234',
    '07 3333 4444',
    '08 9123 4567',
  ];
  const AU_WITH_COUNTRY_CODE = [
    '+61412345678',
    '+61 412 345 678',
    '+61-412-345-678',
    '+61 (0) 412 345 678',
    '+61 0412 345 678',
    '+61 2 9876 5432',
    '+61 (0)2 9876 5432',
    '+61 (02) 9876 5432',
    '+61 (04) 1234 5678',
  ];
  const OTHER_INTERNATIONAL = [
    '+1 (415) 555-2671',
    '+1-415-555-2671',
    '+44 20 7946 0958',
    '+44 (0)20 7946 0958',
    '+86 138 0013 8000',
    '+65 6123 4567',
    '+81 3 1234 5678',
  ];

  for (const phone of [
    ...AU_MOBILES,
    ...AU_LANDLINES,
    ...AU_WITH_COUNTRY_CODE,
    ...OTHER_INTERNATIONAL,
  ]) {
    it(`replaces ${phone} as a single phone number`, () => {
      const result = redactText(`Call ${phone} today.`);
      expect(result.text).toBe('Call [PHONE_1] today.');
      expect(result.counts).toEqual({ ...ZERO, phone: 1 });
      expect(result.total).toBe(1);
    });
  }

  it('numbers phones across formats in order of appearance', () => {
    const result = redactText(
      'Mobile 0412 345 678, office (02) 9876 5432, supplier +44 20 7946 0958.',
    );
    expect(result.text).toBe('Mobile [PHONE_1], office [PHONE_2], supplier [PHONE_3].');
    expect(result.counts).toEqual({ ...ZERO, phone: 3 });
  });

  it('does not mistake plain dates for phone numbers', () => {
    const input =
      'Dates: 19/12/2026, 2026-12-19, 12.03.2026, 04.12.2026 14:30 and 04.12.2026 14.30.';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });

  it('does not match short numbers, amounts, versions or unsupported ranges', () => {
    const input =
      'Ref 12345, year 2026, count 42, $1,234.56, v2.1.0, 0412 345 67, 1300 123 456 and 1800 123 456.';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });

  it('requires an explicit plus for international numbers', () => {
    const input = 'Dial 61 412 345 678 instead.';
    expect(redactText(input).text).toBe(input);
  });

  it('rejects an international number whose country code starts with 0', () => {
    expect(redactText('+012 3456 7890').text).toBe('+012 3456 7890');
  });

  it('never treats an ABN as a phone number', () => {
    const result = redactText('ABN 51 824 753 556 (registered)');
    expect(result.text).toBe('ABN [ABN_1] (registered)');
    expect(result.counts).toEqual({ ...ZERO, abn: 1 });
  });
});

describe('payment card numbers', () => {
  const CARDS: readonly (readonly [string, string])[] = [
    ['Visa, spaced', '4111 1111 1111 1111'],
    ['Visa, hyphenated', '4111-1111-1111-1111'],
    ['Visa, unspaced', '4111111111111111'],
    ['Visa, 13 digits', '4222 2222 2222 2'],
    ['Mastercard', '5500 0000 0000 0004'],
    ['Amex, 4-6-5', '3782 822463 10005'],
    ['Amex, unspaced', '378282246310005'],
    ['Discover', '6011111111111117'],
    ['Diners Club, 14 digits', '3056 9309 0259 04'],
    ['UnionPay, 19 digits, 4-4-4-4-3', '4000 0000 0000 0000 006'],
    ['UnionPay, 19 digits, unspaced', '4000000000000000006'],
  ];

  for (const [name, card] of CARDS) {
    it(`replaces a Luhn-valid ${name}`, () => {
      const result = redactText(`Card: ${card}.`);
      expect(result.text).toBe('Card: [CARD_1].');
      expect(result.counts).toEqual({ ...ZERO, card: 1 });
      expect(result.total).toBe(1);
    });
  }

  it('leaves invalid Luhn candidates, wrong lengths and zero padding alone', () => {
    const input =
      '4111 1111 1111 1112 / 1234 5678 9012 3456 / 4111 1111 1111 / 41111111111111111111 / 0000 0000 0000 0000';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });

  it('reports mixed valid and invalid candidates correctly', () => {
    const result = redactText('Good 4111 1111 1111 1111, bad 4111 1111 1111 1112.');
    expect(result.text).toBe('Good [CARD_1], bad 4111 1111 1111 1112.');
    expect(result.counts).toEqual({ ...ZERO, card: 1 });
  });

  it('finds a card that is followed by another space-separated number', () => {
    const result = redactText('card 4111 1111 1111 1111 203.0.113.42');
    expect(result.text).toBe('card [CARD_1] [IP_1]');
    expect(result.counts).toEqual({ ...ZERO, card: 1, ipv4: 1 });
  });

  it('finds a card that follows a phone number separated only by a space', () => {
    const result = redactText('0412 345 678 4111 1111 1111 1111');
    expect(result.text).toBe('[PHONE_1] [CARD_1]');
    expect(result.counts).toEqual({ ...ZERO, phone: 1, card: 1 });
  });

  it('numbers cards in order of appearance', () => {
    const result = redactText('4111 1111 1111 1111 then 5500-0000-0000-0004');
    expect(result.text).toBe('[CARD_1] then [CARD_2]');
    expect(result.counts).toEqual({ ...ZERO, card: 2 });
  });

  it('leaves a card with one digit changed and a short number alone', () => {
    const input = '4111 1111 1111 1113 550000000000';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });
});

describe('isValidLuhn', () => {
  it('accepts known test numbers across the 13–19 digit range', () => {
    for (const number of [
      '4111111111111111',
      '4222222222222',
      '378282246310005',
      '4000000000000000006',
      '5500000000000004',
    ]) {
      expect(isValidLuhn(number)).toBe(true);
    }
  });

  it('rejects a changed check digit, a transposition and non-digits', () => {
    expect(isValidLuhn('4111111111111112')).toBe(false);
    expect(isValidLuhn('4111111111111121')).toBe(false);
    expect(isValidLuhn('4111 1111 1111 1111')).toBe(false);
    expect(isValidLuhn('')).toBe(false);
    expect(isValidLuhn('abcd')).toBe(false);
  });
});

describe('Australian Business Numbers', () => {
  it('replaces valid contiguous and spaced ABNs', () => {
    for (const abn of [
      '51824753556',
      '51 824 753 556',
      '33051775556',
      '33 051 775 556',
      '83 914 571 673',
    ]) {
      const result = redactText(`ABN ${abn}.`);
      expect(result.text).toBe('ABN [ABN_1].');
      expect(result.counts).toEqual({ ...ZERO, abn: 1 });
      expect(result.total).toBe(1);
    }
  });

  it('rejects wrong checksums, wrong lengths and non-digit endings', () => {
    const input =
      '51 824 753 557 / 51824753557 / 12345678901 / 51 824 753 55 / 5182475355 / 51 824 753 55A';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });

  it('numbers ABNs in order of appearance', () => {
    const result = redactText('Main 51 824 753 556, branch 33 051 775 556.');
    expect(result.text).toBe('Main [ABN_1], branch [ABN_2].');
    expect(result.counts).toEqual({ ...ZERO, abn: 2 });
  });

  it('still finds an ABN immediately followed by a space-separated phone number', () => {
    const result = redactText('ABN 51 824 753 556 0491 570 006');
    expect(result.text).toBe('ABN [ABN_1] [PHONE_1]');
    expect(result.counts).toEqual({ ...ZERO, abn: 1, phone: 1 });
  });
});

describe('IPv4 addresses', () => {
  it('replaces valid addresses, including at a sentence end and with a port', () => {
    const result = redactText(
      'Primary 192.168.1.1:8080, public 203.0.113.42. Range 0.0.0.0 to 255.255.255.255, DNS 8.8.8.8.',
    );
    expect(result.text).toBe(
      'Primary [IP_1]:8080, public [IP_2]. Range [IP_3] to [IP_4], DNS [IP_5].',
    );
    expect(result.counts).toEqual({ ...ZERO, ipv4: 5 });
    expect(result.total).toBe(5);
  });

  it('rejects out-of-range octets, leading zeros, short runs and longer dotted runs', () => {
    const input =
      '256.1.1.1 999.999.999.999 192.168.1.256 192.168.001.001 1.2.3 1.2.3.4.5 10.0.0.1.2 v2.1.0';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.total).toBe(0);
  });

  it('numbers addresses in order of appearance', () => {
    expect(redactText('10.0.0.1 then 10.0.0.2 then 10.0.0.3').text).toBe(
      '[IP_1] then [IP_2] then [IP_3]',
    );
  });
});

describe('mixed text, numbering and preserved surroundings', () => {
  it('scrubs a realistic paragraph and numbers each category separately', () => {
    const input = [
      'Hi Priya,',
      '',
      'Please send the revised quote to priya.sharma@example.com, and cc accounts@example.org.',
      '',
      'For anything urgent, call me on 0491 570 006 or the office on (02) 7010 2600. Our overseas supplier is on +44 20 7946 0958.',
      '',
      'Payment details: card 4111 1111 1111 1111, ABN 51 824 753 556. The invoice is dated 19/12/2026, and the staging server is 203.0.113.42.',
    ].join('\n');
    const expected = [
      'Hi Priya,',
      '',
      'Please send the revised quote to [EMAIL_1], and cc [EMAIL_2].',
      '',
      'For anything urgent, call me on [PHONE_1] or the office on [PHONE_2]. Our overseas supplier is on [PHONE_3].',
      '',
      'Payment details: card [CARD_1], ABN [ABN_1]. The invoice is dated 19/12/2026, and the staging server is [IP_1].',
    ].join('\n');

    const result = redactText(input);
    expect(result.text).toBe(expected);
    expect(result.counts).toEqual({ email: 2, phone: 3, card: 1, abn: 1, ipv4: 1 });
    expect(result.total).toBe(8);
    expect(result.tooLong).toBe(false);
  });

  it('numbers each category independently in order of appearance', () => {
    const input =
      'ip 10.0.0.1 email a@b.co phone 0412345678 ip 10.0.0.2 email c@d.org phone (02) 9876 5432 card 4111 1111 1111 1111 ABN 51 824 753 556';
    expect(redactText(input).text).toBe(
      'ip [IP_1] email [EMAIL_1] phone [PHONE_1] ip [IP_2] email [EMAIL_2] phone [PHONE_2] card [CARD_1] ABN [ABN_1]',
    );
  });

  it('preserves tabs, CRLF newlines and runs of whitespace character for character', () => {
    const input = '  Lead:\r\n\tCall 0412 345 678,\r\n  then email a@b.co.  \n\nEnd';
    expect(redactText(input).text).toBe(
      '  Lead:\r\n\tCall [PHONE_1],\r\n  then email [EMAIL_1].  \n\nEnd',
    );
  });

  it('returns the input untouched when nothing matches', () => {
    const input =
      'Nothing sensitive here — just plain words, 42 and a date, 19/12/2026.';
    const result = redactText(input);
    expect(result.text).toBe(input);
    expect(result.counts).toEqual(ZERO);
    expect(result.total).toBe(0);
    expect(result.tooLong).toBe(false);
  });

  it('writes placeholders once and never re-scans them', () => {
    const result = redactText(
      'a@b.co 0412345678 192.168.1.1 4111 1111 1111 1111 51 824 753 556',
    );
    expect(result.text).toBe('[EMAIL_1] [PHONE_1] [IP_1] [CARD_1] [ABN_1]');
    expect(result.total).toBe(5);
    // Five placeholders → five opening brackets and no nested bracket pairs.
    expect(result.text.split('[').length - 1).toBe(5);
  });
});

describe('overlapping and nested candidates', () => {
  it('prefers the email when an address contains phone-shaped digits', () => {
    for (const input of [
      '0412345678@example.com',
      'foo0412345678@example.com',
      'first.0412-345-678@example.com',
    ]) {
      const result = redactText(input);
      expect(result.text).toBe('[EMAIL_1]');
      expect(result.counts).toEqual({ ...ZERO, email: 1 });
    }
  });

  it('prefers the email when its domain contains a dotted number', () => {
    const result = redactText('user@10.0.0.1.example.com');
    expect(result.text).toBe('[EMAIL_1]');
    expect(result.counts).toEqual({ ...ZERO, email: 1 });
  });

  it('prefers the whole card when a phone-shaped run sits inside it', () => {
    // 14 digits, valid Luhn, and contains the phone number 0412 345 678.
    const card = '4111 0412 345 678';
    const asCard = redactText(card);
    expect(asCard.text).toBe('[CARD_1]');
    expect(asCard.counts).toEqual({ ...ZERO, card: 1 });

    const asPhone = redactText(card, { card: false });
    expect(asPhone.text).toBe('4111 [PHONE_1]');
    expect(asPhone.counts).toEqual({ ...ZERO, phone: 1 });
  });

  it('scrubs an email, an IP and a phone next to each other without eating punctuation', () => {
    const result = redactText('(a@b.co) [192.168.1.1] +44 20 7946 0958.');
    expect(result.text).toBe('([EMAIL_1]) [[IP_1]] [PHONE_1].');
    expect(result.total).toBe(3);
  });
});

describe('category toggles', () => {
  const ALL =
    'Email a@b.co, phone 0412 345 678, card 4111 1111 1111 1111, ABN 51 824 753 556, IP 192.168.1.1';
  const EXPECTED: Readonly<Record<keyof RedactionOptions, string>> = {
    email: 'Email a@b.co, phone [PHONE_1], card [CARD_1], ABN [ABN_1], IP [IP_1]',
    phone: 'Email [EMAIL_1], phone 0412 345 678, card [CARD_1], ABN [ABN_1], IP [IP_1]',
    card: 'Email [EMAIL_1], phone [PHONE_1], card 4111 1111 1111 1111, ABN [ABN_1], IP [IP_1]',
    abn: 'Email [EMAIL_1], phone [PHONE_1], card [CARD_1], ABN 51 824 753 556, IP [IP_1]',
    ipv4: 'Email [EMAIL_1], phone [PHONE_1], card [CARD_1], ABN [ABN_1], IP 192.168.1.1',
  };

  for (const category of REDACTION_CATEGORIES) {
    it(`leaves ${category} text alone when that category is off`, () => {
      const result = redactText(ALL, {
        ...DEFAULT_REDACTION_OPTIONS,
        [category]: false,
      });
      expect(result.text).toBe(EXPECTED[category]);
      expect(result.total).toBe(4);
      expect(result.counts[category]).toBe(0);
      for (const other of REDACTION_CATEGORIES) {
        expect(result.counts[other]).toBe(other === category ? 0 : 1);
      }
    });
  }

  it('merges partial options with the defaults', () => {
    const result = redactText('a@b.co and 192.168.1.1', { ipv4: false });
    expect(result.text).toBe('[EMAIL_1] and 192.168.1.1');
    expect(result.counts).toEqual({ ...ZERO, email: 1 });
  });

  it('returns the input and zero counts when every category is off', () => {
    const result = redactText(ALL, switchedOn());
    expect(result.text).toBe(ALL);
    expect(result.counts).toEqual(ZERO);
    expect(result.total).toBe(0);
  });
});

describe('size guard', () => {
  it('processes an input of exactly MAX_REDACT_INPUT characters', () => {
    const email = ' a@b.co';
    const text = 'x'.repeat(MAX_REDACT_INPUT - email.length) + email;
    expect(text.length).toBe(MAX_REDACT_INPUT);

    const result = redactText(text);
    expect(result.tooLong).toBe(false);
    expect(result.text.endsWith('[EMAIL_1]')).toBe(true);
    expect(result.total).toBe(1);
    expect(result.counts).toEqual({ ...ZERO, email: 1 });
  });

  it('leaves anything larger untouched and flags tooLong', () => {
    const text = 'a@b.co ' + 'x'.repeat(MAX_REDACT_INPUT);
    const result = redactText(text);
    expect(result.tooLong).toBe(true);
    expect(result.text).toBe(text);
    expect(result.total).toBe(0);
    expect(result.counts).toEqual(ZERO);
  });

  it('handles a long repetitive input under the cap with stable numbering', () => {
    const result = redactText('Contact a@b.co. '.repeat(1000));
    expect(result.tooLong).toBe(false);
    expect(result.total).toBe(1000);
    expect(result.counts.email).toBe(1000);
    expect(result.text.startsWith('Contact [EMAIL_1]. ')).toBe(true);
    expect(result.text.endsWith('Contact [EMAIL_1000]. ')).toBe(true);
  });
});
