"use client";
import { browserApi } from "../../lib/browser-api";
import { useState } from "react";

export function LogoutButton() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function logout() {
    setPending(true);
    setFailed(false);
    try {
      const { response } = await browserApi("auth").POST("/auth/logout");
      if (!response.ok) throw new Error();
      window.location.assign("/login");
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={logout}
        disabled={pending}
        className="text-sky-300 underline"
      >
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {failed && (
        <p role="alert" className="text-rose-300">
          Could not sign out. Try again.
        </p>
      )}
    </div>
  );
}
