import { describe, expect, it } from 'vitest';
import {
  emptyToNull,
  parseBooleanOption,
  parseIntegerOption,
  parseNumberOption,
  parsePositiveIntegerOption,
  requireConfirmation,
} from './command-utils.js';

describe('parseNumberOption', () => {
  it('parses integers, decimals, and negative amounts', () => {
    expect(parseNumberOption('10')).toBe(10);
    expect(parseNumberOption('10.50')).toBe(10.5);
    expect(parseNumberOption('-21.40')).toBe(-21.4);
    expect(parseNumberOption('+3')).toBe(3);
    expect(parseNumberOption('.5')).toBe(0.5);
  });

  // Number() would accept the last four; in an amount they are typos, not intent
  it.each(['abc', '', ' ', '12abc', 'NaN', 'Infinity', '0x10', '1e3', ' 5', '1,000'])('rejects %j', (value) => {
    expect(() => parseNumberOption(value)).toThrow('Must be a plain number');
  });
});

describe('parseIntegerOption', () => {
  it('parses whole numbers', () => {
    expect(parseIntegerOption('5')).toBe(5);
    expect(parseIntegerOption('0')).toBe(0);
    expect(parseIntegerOption('-2')).toBe(-2);
  });

  it.each(['1.5', 'abc', '', '1e3', '0x10', '5.0'])('rejects %j', (value) => {
    expect(() => parseIntegerOption(value)).toThrow('Must be a whole number.');
  });
});

describe('parsePositiveIntegerOption', () => {
  it('needs 1 or more', () => {
    expect(parsePositiveIntegerOption('1')).toBe(1);
    expect(() => parsePositiveIntegerOption('0')).toThrow('Must be 1 or more.');
    expect(() => parsePositiveIntegerOption('-3')).toThrow('Must be 1 or more.');
  });
});

describe('parseBooleanOption', () => {
  it('reads true and false in any case', () => {
    expect(parseBooleanOption('true')).toBe(true);
    expect(parseBooleanOption('FALSE')).toBe(false);
  });

  it('rejects anything else, saying how to write the bare flag', () => {
    expect(() => parseBooleanOption('yes')).toThrow(/Must be true or false.*=true/);
  });
});

describe('requireConfirmation', () => {
  it('passes when confirmed', () => {
    expect(() => requireConfirmation('payee', true)).not.toThrow();
  });

  it('fails as invalid usage, with the command to run', () => {
    expect(() => requireConfirmation('payee', false, 'ynab payees delete <payee> --yes')).toThrow(
      expect.objectContaining({ statusCode: 400, hint: expect.stringContaining('ynab payees delete <payee> --yes') })
    );
  });
});

describe('emptyToNull', () => {
  it('turns "" into null and leaves the rest', () => {
    expect(emptyToNull('')).toBeNull();
    expect(emptyToNull('x')).toBe('x');
    expect(emptyToNull(undefined)).toBeUndefined();
  });
});
