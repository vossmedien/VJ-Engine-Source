import { LibraryBig } from "lucide-react";
import type { Messages } from "../i18n";

type Props = {
  messages: Messages;
  onImport: () => void;
};

export function LaunchGuide({ messages, onImport }: Props) {
  return (
    <section className="launch-guide" aria-labelledby="launch-guide-title">
      <div>
        <p className="launch-eyebrow">{messages.launch.live}</p>
        <h3 id="launch-guide-title">{messages.launch.welcomeTitle}</h3>
        <p>{messages.launch.welcomeText}</p>
      </div>
      <ol>
        <li className="active">
          <span>1</span>
          {messages.launch.stepMedia}
        </li>
        <li>
          <span>2</span>
          {messages.launch.stepMusic}
        </li>
        <li>
          <span>3</span>
          {messages.launch.stepOutput}
        </li>
      </ol>
      <button className="launch-guide-action" type="button" onClick={onImport}>
        <LibraryBig size={18} />
        {messages.launch.openLibrary}
      </button>
    </section>
  );
}

export function OperatorPreview({ messages }: { messages: Messages }) {
  return (
    <div className="stage-empty-state" aria-live="polite">
      <div className="stage-empty-art" aria-hidden="true">
        <span className="stage-empty-orb" />
        <span className="stage-empty-wave stage-empty-wave-back" />
        <span className="stage-empty-wave stage-empty-wave-front" />
      </div>
      <div className="stage-empty-copy">
        <p>{messages.preview.exampleLabel}</p>
        <strong>{messages.preview.exampleTitle}</strong>
        <span>{messages.preview.exampleDetail}</span>
      </div>
    </div>
  );
}
