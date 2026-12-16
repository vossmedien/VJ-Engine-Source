export function printHelp() {
  console.log(`Usage:
  VJ_ENGINE_REMOTE_URL="http://127.0.0.1:5188/#/remote" \\
  VJ_ENGINE_REMOTE_TOKEN="..." pnpm live:track-check -- [options]

Options:
  --url <url>              Remote URL from VJ Engine.
  --token <token>          Prefer VJ_ENGINE_REMOTE_TOKEN to avoid shell history.
  --report-json <path>     Write a secret-safe report with mode 0600.
  --require-curator-live   Require a connected, enabled Curator Live source.
  --recognize-shazamkit    Run one ShazamKit recognition attempt.
  --demo-setlist <1-10>    Import a temporary offline set and restore it.
  --setlist-text <text>    Import a custom temporary offline set.
  --setlist-active-index <0-249>
  --keep-imported-setlist  Keep the temporary set after the check.
  --start-pregeneration    Start track-context preparation.
  --include-ai             Include explicitly confirmed mock AI jobs.
  --no-discovery           Disable Discovery jobs for this check.
  --max-tracks <1-10>      Maximum contexts to prepare. Default: 3.
  --ai-seconds <3-12>      AI clip duration. Default: 8.
  --wait-ms <ms>           Preparation wait limit. Default: 45000.
  --require-track-linked-playlist
  --require-no-playlist-duplicates
  --require-pregeneration-task-count <1-10>
  --require-pregeneration-source-count <source>:<1-10>
  --require-pregeneration-unique-assets
`);
}
