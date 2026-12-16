import { desktopCapturer, session } from "electron";

export function configureMediaPermissions(
  devServerUrl: string | undefined,
): void {
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin, details) => {
      const trusted = isTrustedAppUrl(
        details.securityOrigin ||
          requestingOrigin ||
          details.requestingUrl ||
          "",
        devServerUrl,
      );

      if (!trusted) {
        return false;
      }

      const permissionName = permission as string;

      if (permissionName === "display-capture") {
        return true;
      }

      return (
        permissionName === "media" &&
        (details.mediaType === "audio" || details.mediaType === "video")
      );
    },
  );

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const mediaDetails = details as Electron.MediaAccessPermissionRequest;
      const mediaTypes = mediaDetails.mediaTypes ?? [];
      const requestUrl =
        mediaDetails.securityOrigin ||
        details.requestingUrl ||
        webContents.getURL();
      const trusted = isTrustedAppUrl(requestUrl, devServerUrl);
      const mediaRequest =
        permission === "media" &&
        mediaTypes.length > 0 &&
        mediaTypes.every(
          (mediaType) => mediaType === "audio" || mediaType === "video",
        );

      callback(trusted && (permission === "display-capture" || mediaRequest));
    },
  );
}

export function configureSystemAudioCapture(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({
          fetchWindowIcons: false,
          thumbnailSize: { height: 0, width: 0 },
          types: ["screen"],
        })
        .then((sources) => {
          const source = sources[0];

          if (!source) {
            callback({});
            return;
          }

          callback({ audio: "loopback", video: source });
        })
        .catch(() => {
          callback({});
        });
    },
    { useSystemPicker: false },
  );
}

function isTrustedAppUrl(
  rawUrl: string,
  devServerUrl: string | undefined,
): boolean {
  if (!rawUrl) {
    return false;
  }

  try {
    const requestUrl = new URL(rawUrl);

    if (devServerUrl) {
      return requestUrl.origin === new URL(devServerUrl).origin;
    }

    return requestUrl.protocol === "file:";
  } catch {
    return false;
  }
}
