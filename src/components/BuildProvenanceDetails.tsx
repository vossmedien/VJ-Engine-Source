import type { Locale } from "../i18n";

export function BuildProvenanceDetails({
  provenance,
  locale,
  compact = false,
}: {
  provenance: BuildProvenance | null | undefined;
  locale: Locale;
  compact?: boolean;
}) {
  const copy =
    locale === "de"
      ? {
          build: "Build",
          channel: "Kanal",
          clean: "Reproduzierbar",
          commit: "Commit",
          dirty: "Mit lokalen Änderungen",
          title: "Version & Herkunft",
          unavailable: "Keine Build-Herkunft verfügbar",
          version: "Version",
        }
      : {
          build: "Build",
          channel: "Channel",
          clean: "Reproducible",
          commit: "Commit",
          dirty: "Contains local changes",
          title: "Version & provenance",
          unavailable: "No build provenance available",
          version: "Version",
        };

  return (
    <section
      className={compact ? "build-provenance compact" : "build-provenance"}
    >
      <h3>{copy.title}</h3>
      {provenance ? (
        <dl>
          <div>
            <dt>{copy.version}</dt>
            <dd>{provenance.version}</dd>
          </div>
          <div>
            <dt>{copy.commit}</dt>
            <dd title={provenance.commitSha}>
              {shortCommit(provenance.commitSha)}
            </dd>
          </div>
          <div>
            <dt>{copy.channel}</dt>
            <dd>{provenance.channel}</dd>
          </div>
          <div>
            <dt>{copy.build}</dt>
            <dd title={provenance.buildId}>{provenance.buildId}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{provenance.dirty ? copy.dirty : copy.clean}</dd>
          </div>
        </dl>
      ) : (
        <p>{copy.unavailable}</p>
      )}
    </section>
  );
}

function shortCommit(commitSha: string): string {
  return commitSha === "unknown" ? commitSha : commitSha.slice(0, 12);
}
