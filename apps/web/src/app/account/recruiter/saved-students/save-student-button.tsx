"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { browserApi, browserData } from "../../../../lib/browser-api";

export function SaveStudentButton({
  handle,
  saved = false,
}: {
  handle: string;
  saved?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(saved);

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      const api = browserApi("management");
      const params = { path: { handle } };
      browserData(
        added
          ? await api.DELETE("/me/contacts/saved-students/{handle}", { params })
          : await api.PUT("/me/contacts/saved-students/{handle}", { params }),
      );
      setAdded(!added);
      if (saved) router.refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update saved students.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2">
      <Button
        className="justify-self-start"
        variant="outline"
        disabled={busy}
        onClick={toggle}
      >
        {busy ? "Updating…" : added ? "Remove saved student" : "Save student"}
      </Button>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
