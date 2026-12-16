const REMOTE_BUILD_PARAM = "v";
const DEV_BUILD_ID = "dev";

export function currentRemoteClientBuildId(documentRef: Document): string {
  const scriptBuildId = firstAssetBuildId(
    Array.from(documentRef.scripts).map((script) => script.src),
    documentRef.baseURI,
  );

  if (scriptBuildId) {
    return scriptBuildId;
  }

  const links = Array.from(
    documentRef.querySelectorAll<HTMLLinkElement>("link[href]"),
  );
  return (
    firstAssetBuildId(
      links.map((link) => link.href),
      documentRef.baseURI,
    ) ?? DEV_BUILD_ID
  );
}

export function shouldReloadRemoteBuild(
  currentBuildId: string,
  serverBuildId?: string,
): boolean {
  return Boolean(
    serverBuildId &&
    currentBuildId &&
    currentBuildId !== DEV_BUILD_ID &&
    serverBuildId !== currentBuildId,
  );
}

export function remoteBuildReloadUrl(
  currentHref: string,
  nextBuildId: string,
): string {
  const url = new URL(currentHref);
  url.searchParams.set(REMOTE_BUILD_PARAM, nextBuildId);
  return url.toString();
}

export function reloadForRemoteBuild(serverBuildId?: string): boolean {
  const currentBuildId = currentRemoteClientBuildId(window.document);

  if (!shouldReloadRemoteBuild(currentBuildId, serverBuildId)) {
    return false;
  }

  window.location.replace(
    remoteBuildReloadUrl(window.location.href, serverBuildId ?? ""),
  );
  return true;
}

function firstAssetBuildId(urls: string[], baseUrl: string): string | null {
  for (const url of urls) {
    const buildId = assetBuildIdFromUrl(url, baseUrl);

    if (buildId) {
      return buildId;
    }
  }

  return null;
}

function assetBuildIdFromUrl(rawUrl: string, baseUrl: string): string | null {
  try {
    const url = new URL(rawUrl, baseUrl);
    return url.pathname.match(/\/assets\/([^/]+)$/)?.[1] ?? null;
  } catch {
    return null;
  }
}
