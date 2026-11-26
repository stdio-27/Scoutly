"use client";

import { useEffect, useState } from "react";

export function SkillPicker({
  label,
  skills,
  onChange,
}: {
  label: string;
  skills: string[];
  onChange: (skills: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ name: string; slug: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const term = query.trim();
  const canAdd =
    term.length > 0 && /[\p{L}\p{N}]/u.test(term) && skills.length < 20;

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          "/api/editor/skills?q=" + encodeURIComponent(term),
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error();
        setResults(await response.json());
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term]);

  function add(name: string) {
    if (skills.length >= 20) return;
    if (!skills.some((saved) => saved.toLowerCase() === name.toLowerCase()))
      onChange([...skills, name]);
    setQuery("");
    setResults([]);
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2">{label}</legend>
      {skills.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {skills.map((name) => (
            <li key={name}>
              <button
                type="button"
                aria-label={"Remove " + name}
                className="rounded bg-slate-800 px-2 py-1 text-sm"
                onClick={() =>
                  onChange(skills.filter((skill) => skill !== name))
                }
              >
                {name} ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          aria-label={label + " search"}
          value={query}
          maxLength={40}
          onChange={(event) => {
            setQuery(event.target.value);
            setResults([]);
            setFailed(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (canAdd) add(term);
            }
          }}
          className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-900 p-2"
          placeholder="Find or add a skill"
        />
        <button
          type="button"
          disabled={!canAdd}
          onClick={() => add(term)}
          className="rounded border border-slate-600 px-3 disabled:opacity-50"
        >
          Add skill
        </button>
      </div>
      {term && failed && (
        <p role="status" className="text-sm text-slate-300">
          Suggestions are unavailable. You can still add a skill.
        </p>
      )}
      {term && results.length > 0 && (
        <ul
          aria-label={label + " suggestions"}
          className="flex flex-wrap gap-2"
        >
          {results.map((result) => (
            <li key={result.slug}>
              <button
                type="button"
                disabled={skills.length >= 20}
                className="rounded bg-slate-800 px-2 py-1 text-sm disabled:opacity-50"
                onClick={() => add(result.name)}
              >
                {result.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
