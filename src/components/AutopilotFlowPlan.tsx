import type { Messages } from "../i18n";

type AutopilotFlowPlanProps = {
  aiClipCount: number;
  aiEnabled: boolean;
  discoveryClipCount: number;
  discoverySourceCount: number;
  messages: Messages;
  runtimeMinutes: number;
  totalClipCount: number;
};

export function AutopilotFlowPlan({
  aiClipCount,
  aiEnabled,
  discoveryClipCount,
  discoverySourceCount,
  messages,
  runtimeMinutes,
  totalClipCount,
}: AutopilotFlowPlanProps) {
  const sourceDetail =
    discoverySourceCount > 0
      ? formatFlowText(messages.operations.autopilotFlowSourcesDetail, {
          clips: discoveryClipCount,
          sources: discoverySourceCount,
        })
      : messages.operations.autopilotFlowSourcesDisabled;
  const playlistDetail = formatFlowText(
    messages.operations.autopilotFlowPlaylistDetail,
    {
      clips: totalClipCount,
      minutes: runtimeMinutes,
    },
  );

  return (
    <section
      aria-label={messages.operations.autopilotFlowTitle}
      className="autopilot-flow-plan"
    >
      <h4>{messages.operations.autopilotFlowTitle}</h4>
      <div className="autopilot-flow-steps">
        <AutopilotFlowStep
          detail={sourceDetail}
          title={messages.operations.autopilotFlowSourcesTitle}
          value={String(discoverySourceCount)}
        />
        {aiEnabled ? (
          <AutopilotFlowStep
            detail={formatFlowText(messages.operations.autopilotFlowAiDetail, {
              clips: aiClipCount,
            })}
            title={messages.operations.autopilotFlowAiTitle}
            value={String(aiClipCount)}
          />
        ) : null}
        <AutopilotFlowStep
          detail={playlistDetail}
          title={messages.operations.autopilotFlowPlaylistTitle}
          value={String(totalClipCount)}
        />
      </div>
    </section>
  );
}

function AutopilotFlowStep({
  detail,
  title,
  value,
}: {
  detail: string;
  title: string;
  value: string;
}) {
  return (
    <article className="autopilot-flow-step">
      <strong>{value}</strong>
      <span>{title}</span>
      <em>{detail}</em>
    </article>
  );
}

function formatFlowText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}
