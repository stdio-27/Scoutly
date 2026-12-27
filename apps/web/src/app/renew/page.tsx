"use client";
import { browserApi } from "../../lib/browser-api";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export default function RenewPage() {
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    async function renew() {
      try {
        const { response } = await browserApi("auth").POST("/auth/refresh");
        if (response.ok) {
          window.location.replace("/account");
        } else if (response.status === 409) {
          for (let attempt = 0; attempt < 6; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            if (
              (await browserApi("auth").GET("/auth/me", { cache: "no-store" }))
                .response.ok
            ) {
              window.location.replace("/account");
              return;
            }
          }
          setFailed(true);
        } else setFailed(true);
      } catch {
        setFailed(true);
      }
    }
    void renew();
  }, []);

  return (
    <main className="mx-auto max-w-md px-6 py-16">
      {failed ? (
        <p role="alert">
          Your session could not be renewed.{" "}
          <Link className="text-sky-300 underline" href="/login">
            Sign in again
          </Link>
        </p>
      ) : (
        <p role="status">Renewing your session…</p>
      )}
    </main>
  );
}
