"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";

type Skipped = { id: string; name: string; fork: boolean; archived: boolean };
type Progress = { state: string; skipped: Skipped[]; imported: number };

async function github<T>(path = "", method = "GET", body?: object): Promise<T> {
  const response = await fetch("/api/editor/github" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body && JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok)
    throw new Error("GitHub action could not complete. Try again.");
  const content = await response.text();
  return content ? JSON.parse(content) : (undefined as T);
}

export function GitHubPanel() {
  const [login, setLogin] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [job, setJob] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [selection, setSelection] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    void github<{ login: string | null }>()
      .then(({ login }) => setLogin(login))
      .catch(() => setError("Could not load the GitHub connection."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!job) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await github<Progress>("/imports/" + job);
        if (stopped) return;
        setProgress(next);
        if (next.state === "completed") setSkipped(next.skipped);
        else if (next.state !== "failed" && next.state !== "unknown")
          timer = setTimeout(poll, 1200);
      } catch {
        if (!stopped) setError("Could not check import progress.");
      }
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [job]);

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not continue.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function start(includeDefault: boolean) {
    await perform(async () => {
      const { id } = await github<{ id: string }>("/imports", "POST", {
        selected: includeDefault ? [] : selection,
        includeDefault,
      });
      setSelection([]);
      setProgress({ state: "waiting", imported: 0, skipped: [] });
      setJob(id);
    });
  }

  async function disconnect(deleteDrafts: boolean) {
    await perform(async () => {
      await github("", "DELETE", { deleteDrafts });
      setLogin(null);
      setJob("");
      setProgress(null);
      setSkipped([]);
      setDisconnecting(false);
    });
  }

  const running =
    progress && !["failed", "completed", "unknown"].includes(progress.state);
  return (
    <main className="mx-auto grid max-w-2xl gap-5 px-6 py-12">
      <h1 className="text-3xl font-semibold">GitHub import</h1>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status">Loading connection…</p>
      ) : !login ? (
        <div>
          <Button
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                const { url } = await github<{ url: string }>(
                  "/connect",
                  "POST",
                );
                window.location.assign(url);
              })
            }
          >
            Connect GitHub
          </Button>
        </div>
      ) : (
        <>
          <p>
            Connected as <strong>{login}</strong>
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={busy || Boolean(running)}
              onClick={() => void start(true)}
            >
              Import public repositories
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setDisconnecting(true)}
            >
              Disconnect
            </Button>
          </div>
          {disconnecting && (
            <section className="grid gap-3 rounded border border-slate-700 p-4">
              <p>
                Keep or delete your imported drafts? Published projects stay on
                your profile.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void disconnect(false)}
                >
                  Disconnect and keep drafts
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void disconnect(true)}
                >
                  Disconnect and delete drafts
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setDisconnecting(false)}
                >
                  Cancel
                </Button>
              </div>
            </section>
          )}
          {progress && (
            <p role="status">
              {progress.state === "completed"
                ? progress.imported + " new drafts imported."
                : progress.state === "failed" || progress.state === "unknown"
                  ? "The import could not finish. Start another import to retry."
                  : progress.state === "delayed"
                    ? "Waiting to retry the import…"
                    : "Importing repositories…"}
            </p>
          )}
          {progress?.state === "completed" && (
            <Link
              href="/account/profile#projects"
              className="text-sky-300 underline"
            >
              Review imported drafts
            </Link>
          )}
          {skipped.length > 0 && (
            <fieldset className="grid gap-3">
              <legend>Include individual forks or archived repositories</legend>
              {skipped.map((repo) => (
                <label key={repo.id} className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={selection.includes(repo.id)}
                    onChange={(event) =>
                      setSelection((current) =>
                        event.target.checked
                          ? [...current, repo.id]
                          : current.filter((id) => id !== repo.id),
                      )
                    }
                  />
                  {repo.name} (
                  {[repo.fork && "fork", repo.archived && "archived"]
                    .filter(Boolean)
                    .join(", ")}
                  )
                </label>
              ))}
              <div>
                <Button
                  disabled={busy || Boolean(running) || selection.length === 0}
                  onClick={() => void start(false)}
                >
                  Import selected repositories
                </Button>
              </div>
            </fieldset>
          )}
        </>
      )}
    </main>
  );
}
