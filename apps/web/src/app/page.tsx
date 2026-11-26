import { Suspense } from "react";
import HealthLoading from "./health-loading";
import Link from "next/link";
import { createApiClient, healthSchema } from "@scoutly/shared";
import { connection } from "next/server";

async function isApiHealthy() {
  try {
    const client = createApiClient(
      process.env.API_BASE_URL ?? "http://127.0.0.1:3001",
    );
    const { data } = await client.GET("/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    return healthSchema.safeParse(data).success;
  } catch {
    return false;
  }
}

async function HomeContents() {
  await connection();
  const healthy = await isApiHealthy();

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <h1 className="text-4xl font-semibold tracking-tight">Scoutly</h1>
      <Link href="/account" className="mt-4 self-start text-sky-300 underline">
        Sign in or open your account
      </Link>
      <section
        aria-label="Service status"
        className="mt-8 rounded-xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 className="text-lg font-medium">API status</h2>
        <p
          className={healthy ? "mt-2 text-emerald-300" : "mt-2 text-amber-300"}
        >
          {healthy ? "Operational" : "Unavailable"}
        </p>
      </section>
    </main>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<HealthLoading />}>
      <HomeContents />
    </Suspense>
  );
}
