"use client";

import { useState } from "react";
import { Button } from "../../components/ui/button";
import { browserApi, browserData } from "../../lib/browser-api";

export function DownloadData() {
  const [cursor, setCursor] = useState<string | null>(null);
  const [part, setPart] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setBusy(true);
    setError("");
    try {
      const document = browserData(
        await browserApi("management").GET("/me/privacy/export", {
          params: { query: { cursor: cursor ?? undefined } },
        }),
      );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(document, null, 2)], {
          type: "application/json",
        }),
      );
      const link = window.document.createElement("a");
      link.href = url;
      link.download =
        part === 1
          ? "scoutly-data.json"
          : "scoutly-data-part-" + part + ".json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      const next =
        typeof document.nextCursor === "string" ? document.nextCursor : null;
      setCursor(next);
      setPart(next ? part + 1 : 1);
    } catch {
      setError("Could not download your data. Try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button disabled={busy} onClick={download}>
        {busy
          ? "Preparing download…"
          : cursor
            ? "Download next JSON part"
            : "Download JSON"}
      </Button>
      {cursor && <p>Download each part to get your full export.</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
