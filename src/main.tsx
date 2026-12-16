import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

void bootstrap();

async function bootstrap() {
  if (
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("qa-fixture") === "1"
  ) {
    const { installBrowserQaFixture } = await import("./browserQaFixture");
    installBrowserQaFixture();
  }

  const root = document.getElementById("root");

  if (!root) {
    throw new Error("Root element not found");
  }

  createRoot(root).render(<App />);
}
