"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export default function GitHubCallback() {
  const began = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (began.current) return;
    began.current = true;
    const query = new URLSearchParams(window.location.search);
    window.history.replaceState(null, "", window.location.pathname);
    const code = query.get("code");
    const state = query.get("state");

    async function finish() {
      if (!code || !state) {
        setFailed(true);
        return;
      }
      try {
        const response = await fetch("/api/editor/github/callback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, state }),
        });
        if (response.ok) window.location.replace("/account/github");
        else setFailed(true);
      } catch {
        setFailed(true);
      }
    }
    void finish();
  }, []);

  return (
    <main className="mx-auto max-w-xl px-6 py-12">
      {failed ? (
        <p role="alert">
          Could not connect GitHub.{" "}
          <Link href="/account/github" className="text-sky-300 underline">
            Start again
          </Link>
        </p>
      ) : (
        <p role="status">Connecting your GitHub account…</p>
      )}
    </main>
  );
}
