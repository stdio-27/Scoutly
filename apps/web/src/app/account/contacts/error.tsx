"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto grid max-w-3xl gap-3 px-6 py-10">
      <p role="alert">This page could not be loaded.</p>
      <button
        type="button"
        className="justify-self-start text-sky-300 underline"
        onClick={reset}
      >
        Try again
      </button>
    </main>
  );
}
