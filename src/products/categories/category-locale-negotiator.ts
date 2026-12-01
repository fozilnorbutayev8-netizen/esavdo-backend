import { BadRequestException, NotAcceptableException } from '@nestjs/common';
import { CATEGORY_LOCALES, CategoryLocale } from './category-locale.js';

interface LocalePreference {
  locale: CategoryLocale | null;
  quality: number;
  position: number;
}

interface LocaleCandidate {
  locale: CategoryLocale;
  quality: number;
  position: number;
  serverPosition: number;
  exact: boolean;
}

const LOCALE_BY_LOWERCASE = new Map(
  CATEGORY_LOCALES.map((locale) => [locale.toLowerCase(), locale]),
);

export function negotiateCategoryLocale(
  acceptLanguage?: string | string[],
): CategoryLocale {
  if (Array.isArray(acceptLanguage)) {
    acceptLanguage = acceptLanguage.join(',');
  }

  if (!acceptLanguage || acceptLanguage.trim() === '') {
    return CategoryLocale.UZ_LATN;
  }

  const preferences: LocalePreference[] = [];

  for (const [position, rawRange] of acceptLanguage.split(',').entries()) {
    const parts = rawRange
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    if (parts.length === 0) {
      throw new BadRequestException('Noto‘g‘ri Accept-Language sintaksisi');
    }

    const range = parts[0];
    if (!/^\*$|^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(range)) {
      throw new BadRequestException('Noto‘g‘ri Accept-Language sintaksisi');
    }

    let quality = 1;
    if (parts.length > 1) {
      if (
        parts.length !== 2
        || !/^q\s*=\s*(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i.test(parts[1])
      ) {
        throw new BadRequestException('Noto‘g‘ri Accept-Language q qiymati');
      }
      const match = parts[1].match(/^q\s*=\s*(.*)$/i);
      quality = Number(match?.[1]);
      if (!Number.isFinite(quality) || quality < 0 || quality > 1) {
        throw new BadRequestException('Noto‘g‘ri Accept-Language q qiymati');
      }
    }

    const locale = range === '*'
      ? null
      : LOCALE_BY_LOWERCASE.get(range.toLowerCase()) ?? undefined;

    if (locale === undefined) {
      continue;
    }

    const previous = preferences.find((preference) => preference.locale === locale);
    if (previous) {
      if (quality > previous.quality) {
        previous.quality = quality;
        previous.position = position;
      } else if (
        quality === previous.quality
        && position < previous.position
      ) {
        previous.position = position;
      }
    } else {
      preferences.push({ locale, quality, position });
    }
  }

  const exactPreferences = preferences.filter(
    (preference) => preference.locale !== null,
  );
  const wildcardPreferences = preferences.filter(
    (preference) => preference.locale === null,
  );
  const candidates: LocaleCandidate[] = [];

  for (const [serverPosition, locale] of CATEGORY_LOCALES.entries()) {
    const exact = exactPreferences.find((preference) => preference.locale === locale);

    if (exact) {
      if (exact.quality > 0) {
        candidates.push({
          locale,
          quality: exact.quality,
          position: exact.position,
          serverPosition,
          exact: true,
        });
      }
      continue;
    }

    if (wildcardPreferences.length > 0) {
      let wildcard = wildcardPreferences[0];
      for (const preference of wildcardPreferences) {
        if (
          preference.quality > wildcard.quality
          || (
            preference.quality === wildcard.quality
            && preference.position < wildcard.position
          )
        ) {
          wildcard = preference;
        }
      }
      if (wildcard.quality > 0) {
        candidates.push({
          locale,
          quality: wildcard.quality,
          position: wildcard.position,
          serverPosition,
          exact: false,
        });
      }
    }
  }

  if (candidates.length === 0) {
    throw new NotAcceptableException('Qo‘llab-quvvatlanadigan locale topilmadi');
  }

  candidates.sort((left, right) =>
    Number(right.exact) - Number(left.exact)
    || right.quality - left.quality
    || left.position - right.position
    || left.serverPosition - right.serverPosition
  );

  return candidates[0].locale;
}
