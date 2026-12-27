"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { browserApi, browserData } from "../../../../lib/browser-api";

export function WithdrawButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function withdraw() {
    if (!window.confirm("Withdraw this application?")) return;
    setBusy(true);
    setError("");
    try {
      browserData(
        await browserApi("management").POST("/me/applications/{id}/withdraw", {
          params: { path: { id } },
        }),
      );
      router.refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not withdraw your application.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {error && (
        <p role="alert" className="mb-2 text-rose-300">
          {error}
        </p>
      )}
      <Button variant="outline" disabled={busy} onClick={() => void withdraw()}>
        {busy ? "Withdrawing…" : "Withdraw"}
      </Button>
    </div>
  );
}
