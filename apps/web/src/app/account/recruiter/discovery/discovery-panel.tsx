"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "../../../../components/ui/button";
import { blockClass, inputClass } from "../../../../lib/management";

type College = { id: string; name: string };
type Result = {
  handle: string;
  headline: string;
  department: string | null;
  graduationYear: number | null;
  college: College;
  skills: string[];
  projects: { id: string; title: string; description: string }[];
};
type Page = { items: Result[]; nextCursor: string | null };

async function fetchResults(
  params: URLSearchParams,
  signal?: AbortSignal,
): Promise<Page> {
  const response = await fetch(
    "/api/management/discovery/students?" + params.toString(),
    { signal, cache: "no-store" },
  );
  if (response.status === 429) {
    const delay = response.headers.get("retry-after");
    throw new Error(
      delay
        ? "Search limit reached. Try again in " + delay + " seconds."
        : "Search limit reached. Try again shortly.",
    );
  }
  if (!response.ok) throw new Error("Could not search students. Try again.");
  return response.json();
}

export function DiscoveryPanel({ colleges }: { colleges: College[] }) {
  const [results, setResults] = useState<Result[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [filters, setFilters] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const request = new AbortController();
    void fetchResults(new URLSearchParams(), request.signal)
      .then((page) => {
        setResults(page.items);
        setNext(page.nextCursor);
      })
      .catch((failure) => {
        if (!request.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!request.signal.aborted) setBusy(false);
      });
    return () => request.abort();
  }, []);

  async function search(params: URLSearchParams, append = false) {
    setBusy(true);
    setError("");
    try {
      const page = await fetchResults(params);
      setResults((current) =>
        append
          ? [
              ...current,
              ...page.items.filter(
                (item) => !current.some(({ handle }) => handle === item.handle),
              ),
            ]
          : page.items,
      );
      setNext(page.nextCursor);
      if (!append) setFilters(params.toString());
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not search students.",
      );
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    for (const [key, value] of values) {
      const clean = String(value).trim();
      if (!clean) continue;
      if (key === "skills") {
        for (const skill of clean
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean))
          params.append(key, skill);
      } else params.set(key, clean);
    }
    void search(params);
  }

  function more() {
    if (!next) return;
    const params = new URLSearchParams(filters);
    params.set("cursor", next);
    void search(params, true);
  }

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-6 py-10">
      <h1 className="text-3xl font-semibold">Discover students</h1>
      <form onSubmit={submit} className={blockClass}>
        <label>
          Search student work
          <input
            name="q"
            maxLength={120}
            className={inputClass}
            placeholder="Search skills, projects, or headlines"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label>
            Skills (comma-separated)
            <input
              maxLength={480}
              name="skills"
              className={inputClass}
              placeholder="TypeScript, SQL"
            />
          </label>
          <div>
            <label htmlFor="skill-match">Match skills</label>
            <select id="skill-match" name="skillMode" className={inputClass}>
              <option value="all">All selected skills</option>
              <option value="any">Any selected skill</option>
            </select>
          </div>
          <label>
            Graduation year
            <input
              name="graduationYear"
              type="number"
              min={1900}
              max={2200}
              className={inputClass}
            />
          </label>
          <label>
            Department
            <input name="department" maxLength={100} className={inputClass} />
          </label>
          <div>
            <label htmlFor="discovery-college">College</label>
            <select
              id="discovery-college"
              name="college"
              className={inputClass}
            >
              <option value="">All eligible colleges</option>
              {colleges.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="has-projects">Published projects</label>
            <select id="has-projects" name="hasProjects" className={inputClass}>
              <option value="">Any</option>
              <option value="true">Has published projects</option>
              <option value="false">No published projects</option>
            </select>
          </div>
        </div>
        <div>
          <Button disabled={busy} type="submit">
            {busy ? "Searching…" : "Search"}
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      {!busy && !error && !results.length && (
        <p role="status">No students match these filters.</p>
      )}
      {results.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {results.map((student) => (
            <article key={student.handle} className={blockClass}>
              <header>
                <h2 className="text-lg font-semibold break-words">
                  <Link
                    className="text-sky-300 hover:underline"
                    href={
                      "/account/recruiter/discovery/" +
                      encodeURIComponent(student.handle)
                    }
                    prefetch={false}
                  >
                    {student.headline || "@" + student.handle}
                  </Link>
                </h2>
                <p className="text-sm text-slate-300">
                  {[
                    student.college.name,
                    student.department,
                    student.graduationYear,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </header>
              {student.skills.length > 0 && (
                <ul aria-label="Skills" className="flex flex-wrap gap-2">
                  {student.skills.map((skill) => (
                    <li
                      key={skill}
                      className="rounded bg-slate-800 px-2 py-1 text-sm"
                    >
                      {skill}
                    </li>
                  ))}
                </ul>
              )}
              {student.projects.length > 0 && (
                <div className="grid gap-2">
                  <h3 className="font-semibold">Projects</h3>
                  {student.projects.map((project) => (
                    <div key={project.id}>
                      <p className="font-medium">{project.title}</p>
                      <p className="line-clamp-2 break-words text-sm text-slate-300">
                        {project.description}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      {next && (
        <div>
          <Button variant="outline" disabled={busy} onClick={more}>
            Load more students
          </Button>
        </div>
      )}
    </main>
  );
}
