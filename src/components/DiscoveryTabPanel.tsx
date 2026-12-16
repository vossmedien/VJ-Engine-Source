import { Loader2, Search, XCircle } from "lucide-react";
import { useState } from "react";
import type { Messages } from "../i18n";
import { JobSummary, NumberField } from "./OperationControls";

type DiscoverySubTab = "sources" | "profile" | "limits";

type DiscoveryTabPanelProps = {
  messages: Messages;
  providers: ProviderOpsStatus[];
  discoveryProviders: ProviderOpsStatus[];
  selectedProviderIds: string[];
  selectedDiscoveryProviders: string[];
  discoveryRunning: boolean;
  latestRun: CuratorRunStatus | null;
  style: string;
  targetCount: number;
  maxDownloads: number;
  minDuration: number;
  maxDuration: number;
  quality: number;
  rejectTerms: string;
  onProviderToggle: (providerId: string, checked: boolean) => void;
  onRejectTermsChange: (value: string) => void;
  onStartDiscovery: () => void;
  onStyleChange: (value: string) => void;
  onTargetCountChange: (value: number) => void;
  onMaxDownloadsChange: (value: number) => void;
  onMinDurationChange: (value: number) => void;
  onMaxDurationChange: (value: number) => void;
  onCancel: () => void;
  onQualityChange: (value: number) => void;
};

const tabIds: DiscoverySubTab[] = ["sources", "profile", "limits"];

export function DiscoveryTabPanel({
  messages,
  providers,
  discoveryProviders,
  selectedProviderIds,
  selectedDiscoveryProviders,
  discoveryRunning,
  latestRun,
  style,
  targetCount,
  maxDownloads,
  minDuration,
  maxDuration,
  quality,
  rejectTerms,
  onProviderToggle,
  onRejectTermsChange,
  onStartDiscovery,
  onStyleChange,
  onTargetCountChange,
  onMaxDownloadsChange,
  onMinDurationChange,
  onMaxDurationChange,
  onCancel,
  onQualityChange,
}: DiscoveryTabPanelProps) {
  const [activeSubTab, setActiveSubTab] = useState<DiscoverySubTab>("sources");

  return (
    <div className="operations-block discovery-block">
      <div className="operation-subtabs">
        {tabIds.map((tabId) => (
          <button
            className={activeSubTab === tabId ? "active" : ""}
            key={tabId}
            type="button"
            onClick={() => setActiveSubTab(tabId)}
          >
            {subTabLabel(messages, tabId)}
          </button>
        ))}
      </div>

      {activeSubTab === "sources" ? (
        <DiscoverySources
          discoveryProviders={discoveryProviders}
          messages={messages}
          providers={providers}
          selectedProviderIds={selectedProviderIds}
          onProviderToggle={onProviderToggle}
        />
      ) : null}

      {activeSubTab === "profile" ? (
        <DiscoveryProfile
          messages={messages}
          rejectTerms={rejectTerms}
          style={style}
          onRejectTermsChange={onRejectTermsChange}
          onStyleChange={onStyleChange}
        />
      ) : null}

      {activeSubTab === "limits" ? (
        <DiscoveryLimits
          maxDownloads={maxDownloads}
          maxDuration={maxDuration}
          messages={messages}
          minDuration={minDuration}
          quality={quality}
          targetCount={targetCount}
          onMaxDownloadsChange={onMaxDownloadsChange}
          onMaxDurationChange={onMaxDurationChange}
          onMinDurationChange={onMinDurationChange}
          onQualityChange={onQualityChange}
          onTargetCountChange={onTargetCountChange}
        />
      ) : null}

      <div className="operations-actions discovery-actions">
        <button
          className={discoveryRunning ? "ops-button pending" : "ops-button"}
          disabled={!selectedDiscoveryProviders.length || discoveryRunning}
          type="button"
          onClick={onStartDiscovery}
        >
          {discoveryRunning ? (
            <Loader2 className="spin-icon" size={16} />
          ) : (
            <Search size={16} />
          )}
          <span>
            {discoveryRunning
              ? messages.operations.discoveryStarted
              : messages.operations.startDiscovery}
          </span>
        </button>
        {discoveryRunning ? (
          <button
            className="ops-button secondary danger"
            type="button"
            onClick={onCancel}
          >
            <XCircle size={16} />
            <span>{messages.operations.cancelRun}</span>
          </button>
        ) : null}
        <JobSummary
          label={messages.operations.latestRun}
          status={latestRun?.status}
          statusLabels={messages.operations.status}
        />
      </div>
    </div>
  );
}

function DiscoverySources({
  discoveryProviders,
  messages,
  providers,
  selectedProviderIds,
  onProviderToggle,
}: {
  discoveryProviders: ProviderOpsStatus[];
  messages: Messages;
  providers: ProviderOpsStatus[];
  selectedProviderIds: string[];
  onProviderToggle: (providerId: string, checked: boolean) => void;
}) {
  return (
    <div className="discovery-section">
      <div className="operations-list compact">
        {providers.map((provider) => (
          <div className="operations-row" key={provider.id}>
            <span>{provider.name}</span>
            <strong>
              {provider.configured
                ? messages.operations.configured
                : messages.operations.missingKey}
            </strong>
          </div>
        ))}
      </div>
      <div className="operations-provider-choice compact">
        {discoveryProviders.map((provider) => (
          <label className="operations-provider-option" key={provider.id}>
            <input
              checked={selectedProviderIds.includes(provider.id)}
              disabled={!provider.configured}
              type="checkbox"
              onChange={(event) =>
                onProviderToggle(provider.id, event.currentTarget.checked)
              }
            />
            <span>{provider.name}</span>
            <strong>
              {provider.configured
                ? messages.operations.configured
                : messages.operations.missingKey}
            </strong>
          </label>
        ))}
      </div>
    </div>
  );
}

function DiscoveryProfile({
  messages,
  rejectTerms,
  style,
  onRejectTermsChange,
  onStyleChange,
}: {
  messages: Messages;
  rejectTerms: string;
  style: string;
  onRejectTermsChange: (value: string) => void;
  onStyleChange: (value: string) => void;
}) {
  return (
    <div className="operations-fields">
      <label className="operations-field operations-field-wide">
        <span>{messages.operations.discoveryStyle}</span>
        <input
          type="text"
          value={style}
          onChange={(event) => onStyleChange(event.currentTarget.value)}
        />
      </label>
      <label className="operations-field operations-field-wide">
        <span>{messages.operations.rejectTerms}</span>
        <input
          type="text"
          value={rejectTerms}
          onChange={(event) => onRejectTermsChange(event.currentTarget.value)}
        />
      </label>
      <p className="operation-note">{messages.operations.fullHdOnly}</p>
      <p className="operation-note">{messages.operations.stockOptional}</p>
    </div>
  );
}

function DiscoveryLimits({
  maxDownloads,
  maxDuration,
  messages,
  minDuration,
  quality,
  targetCount,
  onMaxDownloadsChange,
  onMaxDurationChange,
  onMinDurationChange,
  onQualityChange,
  onTargetCountChange,
}: {
  maxDownloads: number;
  maxDuration: number;
  messages: Messages;
  minDuration: number;
  quality: number;
  targetCount: number;
  onMaxDownloadsChange: (value: number) => void;
  onMaxDurationChange: (value: number) => void;
  onMinDurationChange: (value: number) => void;
  onQualityChange: (value: number) => void;
  onTargetCountChange: (value: number) => void;
}) {
  return (
    <div className="operations-fields">
      <NumberField
        label={messages.operations.targetCount}
        max={40}
        min={1}
        value={targetCount}
        onChange={onTargetCountChange}
      />
      <NumberField
        label={messages.operations.maxDownloads}
        max={10}
        min={1}
        value={maxDownloads}
        onChange={onMaxDownloadsChange}
      />
      <NumberField
        label={messages.operations.minDuration}
        max={900}
        min={10}
        value={minDuration}
        onChange={onMinDurationChange}
      />
      <NumberField
        label={messages.operations.maxDuration}
        max={1800}
        min={30}
        value={maxDuration}
        onChange={onMaxDurationChange}
      />
      <NumberField
        label={messages.operations.quality}
        max={1}
        min={0}
        step={0.05}
        value={quality}
        onChange={onQualityChange}
      />
    </div>
  );
}

function subTabLabel(messages: Messages, tabId: DiscoverySubTab): string {
  if (tabId === "sources") {
    return messages.operations.discoverySources;
  }

  if (tabId === "profile") {
    return messages.operations.discoveryProfile;
  }

  return messages.operations.discoveryLimits;
}
