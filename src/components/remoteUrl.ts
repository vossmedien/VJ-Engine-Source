import type { Locale } from "../i18n";

export function withRemoteLocale(url: string, locale: Locale): string {
  if (!url) {
    return "";
  }

  try {
    const remoteUrl = new URL(url);
    remoteUrl.searchParams.set("locale", locale);
    return remoteUrl.toString();
  } catch {
    return url;
  }
}
