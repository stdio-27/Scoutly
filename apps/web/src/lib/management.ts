export async function management<T>(
  path: string,
  method = "GET",
  data?: object,
): Promise<T> {
  return (await managementPage<T>(path, method, data)).data;
}

export async function managementPage<T>(
  path: string,
  method = "GET",
  data?: object,
) {
  const response = await fetch("/api/management/" + path, {
    method,
    cache: "no-store",
    headers: data ? { "content-type": "application/json" } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      typeof result?.message === "string"
        ? result.message
        : "The request could not be completed.",
    );
  return {
    data: result as T,
    nextCursor: response.headers.get("x-next-cursor"),
  };
}

export const inputClass =
  "w-full rounded border border-slate-600 bg-slate-900 px-3 py-2";
export const blockClass = "grid gap-4 rounded-lg border border-slate-700 p-4";
