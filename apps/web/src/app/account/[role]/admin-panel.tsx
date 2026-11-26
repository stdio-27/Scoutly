"use client";

import { type FormEvent, useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { blockClass, inputClass, management } from "../../../lib/management";

type Review = {
  id: string;
  user: { email: string };
  organization: {
    name: string;
    website: string | null;
    hiringFor: string | null;
  };
};
type College = {
  id: string;
  name: string;
  slug: string;
  emailDomains: string[];
  recruiterDiscoveryOptIn: boolean;
};
type Account = { id: string; email: string; role: string; status: string };

async function lookups() {
  return Promise.all([
    management<Review[]>("admin/recruiters"),
    management<College[]>("admin/colleges"),
  ]);
}

export function AdminPanel() {
  const [queue, setQueue] = useState<Review[] | null>(null);
  const [colleges, setColleges] = useState<College[]>([]);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    void lookups()
      .then(([reviews, entries]) => {
        setQueue(reviews);
        setColleges(entries);
      })
      .catch((failure) => setError(failure.message));
  }, []);

  async function perform(work: () => Promise<void>, success?: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      if (success) setMessage(success);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not complete the action.",
      );
    } finally {
      setBusy(false);
    }
  }

  function review(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const fields = new FormData(
      event.currentTarget,
      (event.nativeEvent as SubmitEvent).submitter,
    );
    void perform(async () => {
      await management(
        "admin/recruiters/" + id + "/review",
        "POST",
        Object.fromEntries(fields),
      );
      setQueue((current) => current?.filter((item) => item.id !== id) ?? []);
    }, "Recruiter decision saved. Email queued.");
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void perform(async () => {
      const college = await management<College>("admin/colleges", "POST", {
        name: fields.get("name"),
        slug: fields.get("slug"),
        emailDomains: String(fields.get("domains"))
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      });
      setColleges((current) =>
        [...current, college].sort((a, b) => a.name.localeCompare(b.name)),
      );
      form.reset();
    }, "College created.");
  }

  function setDiscovery(college: College) {
    void perform(async () => {
      const updated = await management<College>(
        "admin/colleges/" + college.id + "/discovery",
        "POST",
        { optedIn: !college.recruiterDiscoveryOptIn },
      );
      setColleges((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    }, "College discovery setting saved.");
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void perform(async () => {
      await management(
        "admin/colleges/" + fields.get("college") + "/invitations",
        "POST",
        { email: fields.get("email") },
      );
      form.reset();
    }, "College administrator invited. Email queued.");
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query"));
    void perform(async () =>
      setAccounts(
        await management<Account[]>(
          "admin/users?q=" + encodeURIComponent(query),
        ),
      ),
    );
  }

  function suspend(account: Account) {
    if (!window.confirm("Suspend " + account.email + "?")) return;
    void perform(async () => {
      await management("admin/users/" + account.id + "/suspend", "POST");
      setAccounts(
        (current) =>
          current?.map((item) =>
            item.id === account.id ? { ...item, status: "suspended" } : item,
          ) ?? [],
      );
    }, "User suspended.");
  }

  return (
    <div className="mt-6 grid gap-6">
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
      <section className={blockClass}>
        <h2 className="text-xl font-semibold">Recruiter approval queue</h2>
        {!queue && !error && <p role="status">Loading applications…</p>}
        {queue?.length === 0 && <p>No pending applications.</p>}
        {queue?.map((item) => (
          <form
            key={item.id}
            className={blockClass}
            onSubmit={(event) => review(event, item.id)}
          >
            <div className="grid gap-1">
              <h3 className="font-semibold">{item.organization.name}</h3>
              <p className="break-all">{item.user.email}</p>
              <p className="break-all">{item.organization.website}</p>
              <p className="whitespace-pre-wrap break-words">
                {item.organization.hiringFor}
              </p>
            </div>
            <label>
              Review reason
              <textarea
                className={inputClass}
                name="reason"
                required
                maxLength={1000}
              />
            </label>
            <div className="flex flex-wrap gap-3">
              <Button
                name="decision"
                value="approved"
                type="submit"
                disabled={busy}
              >
                Approve
              </Button>
              <Button
                name="decision"
                value="rejected"
                type="submit"
                variant="outline"
                disabled={busy}
              >
                Reject
              </Button>
            </div>
          </form>
        ))}
      </section>
      <form className={blockClass} onSubmit={create}>
        <h2 className="text-xl font-semibold">Create college</h2>
        <label>
          College name
          <input className={inputClass} name="name" required maxLength={160} />
        </label>
        <label>
          College slug
          <input className={inputClass} name="slug" required maxLength={60} />
        </label>
        <label>
          College email domains
          <input
            className={inputClass}
            name="domains"
            required
            placeholder="college.example, another.example"
          />
        </label>
        <div>
          <Button type="submit" disabled={busy}>
            Create college
          </Button>
        </div>
      </form>
      <section className={blockClass}>
        <h2 className="text-xl font-semibold">College discovery opt-ins</h2>
        <p>These choices apply when recruiter scope is set to opted in.</p>
        {colleges.map((college) => (
          <div
            key={college.id}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span>{college.name}</span>
            <Button
              variant="outline"
              disabled={busy}
              aria-label={
                (college.recruiterDiscoveryOptIn ? "Opt out " : "Opt in ") +
                college.name
              }
              onClick={() => setDiscovery(college)}
            >
              {college.recruiterDiscoveryOptIn ? "Opt out" : "Opt in"}
            </Button>
          </div>
        ))}
      </section>
      <form className={blockClass} onSubmit={invite}>
        <h2 className="text-xl font-semibold">Invite college administrator</h2>
        <label htmlFor="invite-college">College</label>
        <select
          id="invite-college"
          className={inputClass}
          name="college"
          required
          defaultValue=""
        >
          <option value="" disabled>
            Choose a college
          </option>
          {colleges.map((college) => (
            <option key={college.id} value={college.id}>
              {college.name}
            </option>
          ))}
        </select>
        <label>
          Administrator email
          <input
            className={inputClass}
            type="email"
            name="email"
            required
            maxLength={254}
          />
        </label>
        <div>
          <Button type="submit" disabled={busy}>
            Send invitation
          </Button>
        </div>
      </form>
      <section className={blockClass}>
        <h2 className="text-xl font-semibold">Manage users</h2>
        <form className="grid gap-3" onSubmit={search}>
          <label>
            User email search
            <input className={inputClass} name="query" maxLength={254} />
          </label>
          <div>
            <Button type="submit" disabled={busy}>
              Find users
            </Button>
          </div>
        </form>
        {accounts?.length === 0 && <p>No users found.</p>}
        {accounts?.map((account) => (
          <div
            key={account.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700 pt-3"
          >
            <div className="min-w-0">
              <p className="break-all">{account.email}</p>
              <p className="text-sm text-slate-300">
                {account.role.replaceAll("_", " ")} · {account.status}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={busy || account.status !== "active"}
              onClick={() => suspend(account)}
            >
              Suspend user
            </Button>
          </div>
        ))}
      </section>
    </div>
  );
}
