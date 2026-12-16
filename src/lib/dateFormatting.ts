import type { Locale } from "../i18n";

const localeMap: Record<Locale, string> = {
  de: "de-DE",
  en: "en-US",
};

export function formatDateTime(
  value: string | undefined,
  locale: Locale,
): string {
  if (!value) {
    return "-";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return new Intl.DateTimeFormat(localeMap[locale], {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}
