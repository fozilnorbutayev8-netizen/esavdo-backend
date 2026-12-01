import { BadRequestException, NotAcceptableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { CategoryLocale } from './category-locale.js';
import { negotiateCategoryLocale } from './category-locale-negotiator.js';

describe('negotiateCategoryLocale', () => {
  it('defaults to uz-Latn when header is missing or empty', () => {
    expect(negotiateCategoryLocale()).toBe(CategoryLocale.UZ_LATN);
    expect(negotiateCategoryLocale('   ')).toBe(CategoryLocale.UZ_LATN);
  });

  it('negotiates exact canonical locales case-insensitively', () => {
    expect(negotiateCategoryLocale('ru, uz-Latn;q=0.8')).toBe(CategoryLocale.RU);
    expect(negotiateCategoryLocale('UZ-lATn')).toBe(CategoryLocale.UZ_LATN);
  });

  it('uses q values and stable header order for ties', () => {
    expect(negotiateCategoryLocale('ru;q=0.5, en;q=0.9')).toBe(CategoryLocale.EN);
    expect(negotiateCategoryLocale('ru;q=0.8, en;q=0.8')).toBe(CategoryLocale.RU);
  });

  it('merges duplicate locales by highest q and original highest-q position', () => {
    expect(negotiateCategoryLocale('ru;q=0.5, en;q=0.8, ru;q=0.8')).toBe(CategoryLocale.EN);
  });

  it('supports wildcard with server locale order', () => {
    expect(negotiateCategoryLocale('*')).toBe(CategoryLocale.UZ_LATN);
    expect(negotiateCategoryLocale('*;q=0.7, ru;q=0.9')).toBe(CategoryLocale.RU);
  });

  it('does not let wildcard restore a locale explicitly set to q=0', () => {
    expect(negotiateCategoryLocale('*;q=1, uz-Latn;q=0')).toBe(CategoryLocale.UZ_CYRL);
  });

  it('does not map unsupported aliases to canonical locales', () => {
    expect(() => negotiateCategoryLocale('uz, ru-RU')).toThrow(NotAcceptableException);
  });

  it('ignores valid unsupported ranges and returns 406 when none remain', () => {
    expect(() => negotiateCategoryLocale('fr-FR, de')).toThrow(NotAcceptableException);
  });

  it('rejects malformed syntax and q values with 400', () => {
    expect(() => negotiateCategoryLocale('en;q=abc')).toThrow(BadRequestException);
    expect(() => negotiateCategoryLocale('en;q=1.001')).toThrow(BadRequestException);
    expect(() => negotiateCategoryLocale('en;q=0.1234')).toThrow(BadRequestException);
  });

  it('throws NotAcceptableException when all positive locales are excluded', () => {
    expect(() => negotiateCategoryLocale(
      'uz-Latn;q=0, uz-Cyrl;q=0, ru;q=0, en;q=0',
    )).toThrow(NotAcceptableException);
  });
});
