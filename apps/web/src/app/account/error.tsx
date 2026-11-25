"use client";

export default function AccountError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <p role="alert">Could not load your account.</p>
      <button onClick={reset} className="mt-4 text-sky-300 underline">
        Try again
      </button>
    </main>
  );
}
