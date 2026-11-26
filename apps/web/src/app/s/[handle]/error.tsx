"use client";

export default function ProfileError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <p role="alert">Could not load the profile.</p>
      <button className="mt-4 text-sky-300 underline" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
