"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import {
  blockClass,
  management,
  managementPage,
} from "../../../../lib/management";
import { cursorPath } from "../../../../lib/cursor";
import {
  openingLabels,
  payText,
  type Opening,
  type OpeningFields,
} from "../../../../lib/openings";
import { OpeningForm } from "./opening-form";

export function OpeningsDashboard() {
  const [rows, setRows] = useState<Opening[] | null>(null);
  const [draft, setDraft] = useState<Opening | "new" | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  useEffect(() => {
    void managementPage<Opening[]>("recruiter/openings")
      .then(({ data, nextCursor }) => {
        setRows(data);
        setNextCursor(nextCursor);
      })
      .catch((failure) => setError(failure.message));
  }, []);

  async function perform(work: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      setMessage(success);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save the opening.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!nextCursor) return;
    setBusy(true);
    setError("");
    try {
      const page = await managementPage<Opening[]>(
        cursorPath("recruiter/openings", nextCursor),
      );
      setRows((current) => [...(current ?? []), ...page.data]);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Could not load openings.",
      );
    } finally {
      setBusy(false);
    }
  }

  function replace(opening: Opening) {
    setRows((current) =>
      current?.some(({ id }) => id === opening.id)
        ? current.map((row) => (row.id === opening.id ? opening : row))
        : [opening, ...(current ?? [])],
    );
  }

  async function save(input: OpeningFields) {
    const id = draft && draft !== "new" ? draft.id : null;
    await perform(
      async () => {
        const opening = await management<Opening>(
          "recruiter/openings" + (id ? "/" + id : ""),
          id ? "PUT" : "POST",
          input,
        );
        replace(opening);
        setDraft(null);
      },
      id ? "Opening saved." : "Draft created.",
    );
  }

  async function action(
    row: Opening,
    value: "publish" | "pause" | "close" | "fill" | "delete",
  ) {
    if (
      (value === "close" || value === "fill" || value === "delete") &&
      !window.confirm(
        value === "delete"
          ? "Delete " + row.title + "?"
          : (value === "fill"
              ? "Mark " + row.title + " as filled?"
              : "Close " + row.title + "?") + " Open applications will end.",
      )
    )
      return;
    const url = "recruiter/openings/" + row.id;
    const messages = {
      publish: "Opening published.",
      pause: "Opening paused.",
      close: "Opening closed.",
      fill: "Opening marked filled.",
      delete: "Draft deleted.",
    };
    await perform(async () => {
      if (value === "delete") {
        await management(url, "DELETE");
        setRows((current) => current?.filter(({ id }) => id !== row.id) ?? []);
      } else replace(await management<Opening>(url + "/" + value, "POST"));
    }, messages[value]);
  }

  return (
    <main className="mx-auto grid max-w-4xl gap-5 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">Your openings</h1>
        {rows && !draft && (
          <Button
            disabled={busy}
            onClick={() => {
              setError("");
              setDraft("new");
            }}
          >
            New opening
          </Button>
        )}
      </header>
      {message && (
        <p role="status" className="text-emerald-300">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      {!rows && !error && <p role="status">Loading openings…</p>}
      {draft && (
        <OpeningForm
          key={draft === "new" ? "new" : draft.id}
          existing={draft === "new" ? undefined : draft}
          busy={busy}
          onSave={save}
          onCancel={() => setDraft(null)}
        />
      )}
      {!draft && rows?.length === 0 && <p>You have no openings yet.</p>}
      {!draft &&
        rows?.map((row) => (
          <article key={row.id} className={blockClass}>
            <div>
              <h2 className="text-xl font-semibold break-words">{row.title}</h2>
              <p className="mt-1 text-slate-300">
                {openingLabels[row.type]} · {payText(row)} ·{" "}
                <span className="capitalize">{row.status}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(row.status === "draft" || row.status === "paused") && (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => void action(row, "publish")}
                  >
                    Publish
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setDraft(row);
                    }}
                  >
                    Edit brief
                  </Button>
                </>
              )}
              {row.status === "published" && (
                <Link
                  className="self-center px-2 text-sky-300 underline"
                  href={"/account/recruiter/openings/" + row.id + "/matches"}
                >
                  View ranked matches
                </Link>
              )}
              {row.status !== "draft" && (
                <Link
                  className="self-center px-2 text-sky-300 underline"
                  href={
                    "/account/recruiter/openings/" + row.id + "/applications"
                  }
                >
                  Review applications
                </Link>
              )}
              {row.status === "published" && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void action(row, "pause")}
                >
                  Pause
                </Button>
              )}
              {(row.status === "published" || row.status === "paused") && (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void action(row, "close")}
                  >
                    Close opening
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void action(row, "fill")}
                  >
                    Mark filled
                  </Button>
                </>
              )}
              {row.status === "draft" && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void action(row, "delete")}
                >
                  Delete draft
                </Button>
              )}
            </div>
          </article>
        ))}
      {nextCursor && !draft && (
        <Button onClick={loadMore} disabled={busy}>
          More openings
        </Button>
      )}
    </main>
  );
}
