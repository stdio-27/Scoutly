"use client";

export default function ReviewPoliciesError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto grid max-w-md gap-4 px-6 py-12">
      <p role="alert">Could not load the policies.</p>
      <button
        type="button"
        onClick={reset}
        className="text-left text-sky-300 underline"
      >
        Try again
      </button>
    </main>
  );
}
