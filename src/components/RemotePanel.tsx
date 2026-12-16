import { ExternalLink, QrCode } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Locale, Messages } from "../i18n";
import { withRemoteLocale } from "./remoteUrl";

type RemotePanelProps = {
  locale: Locale;
  messages: Messages;
  remoteStatus: RemoteStatus | null;
};

export function RemotePanel({
  locale,
  messages,
  remoteStatus,
}: RemotePanelProps) {
  const [qrCode, setQrCode] = useState<{
    url: string;
    dataUrl: string;
  } | null>(null);
  const lanUrl = withRemoteLocale(remoteStatus?.lanUrl ?? "", locale);

  useEffect(() => {
    let cancelled = false;

    if (!lanUrl) {
      return;
    }

    void QRCode.toDataURL(lanUrl, {
      margin: 1,
      width: 160,
      color: {
        dark: "#101116",
        light: "#f4f6f8",
      },
    }).then((dataUrl) => {
      if (!cancelled) {
        setQrCode({ url: lanUrl, dataUrl });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [lanUrl]);

  return (
    <section className="remote-panel" aria-labelledby="remote-heading">
      <div className="panel-heading">
        <div>
          <h2 id="remote-heading">{messages.remote.title}</h2>
          <p>
            {remoteStatus?.enabled
              ? messages.remote.subtitle
              : messages.remote.unavailable}
          </p>
        </div>
        <span className="remote-status">
          {remoteStatus?.enabled
            ? messages.remote.statusOnline
            : messages.remote.statusOffline}
        </span>
      </div>

      {remoteStatus?.enabled ? (
        <div className="remote-grid">
          <div className="remote-qr" aria-label={messages.remote.qr}>
            {qrCode?.url === lanUrl ? (
              <img src={qrCode.dataUrl} alt={messages.remote.qr} />
            ) : (
              <QrCode size={64} />
            )}
          </div>
          <div className="remote-details">
            <RemoteField label={messages.remote.lanUrl} value={lanUrl} />
            <RemoteField
              label={messages.remote.token}
              value={remoteStatus.token ?? ""}
            />
            <RemoteField
              label={messages.remote.connectedClients}
              value={String(remoteStatus.websocketClients)}
            />
            <a
              className="remote-open"
              href={lanUrl}
              rel="noreferrer"
              target="_blank"
            >
              <ExternalLink size={15} />
              <span>{messages.remote.openRemote}</span>
            </a>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function RemoteField({ label, value }: { label: string; value: string }) {
  return (
    <div className="remote-field">
      <span>{label}</span>
      <strong>{value || "--"}</strong>
    </div>
  );
}
