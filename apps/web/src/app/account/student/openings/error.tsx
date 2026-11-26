"use client";

import { Button } from "../../../../components/ui/button";

export default function OpeningsError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto grid max-w-3xl justify-items-start gap-4 px-6 py-10">
      <p role="alert">Could not load openings.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
