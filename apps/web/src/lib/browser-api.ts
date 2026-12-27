import { createApiClient } from "@scoutly/shared";

export function browserApi(proxy: "auth" | "editor" | "management") {
  const origin = window.location.origin;
  return createApiClient(origin, {
    async fetch(request) {
      const url = new URL(request.url);
      let path = url.pathname;
      if (proxy === "auth") path = path.slice("/auth".length);
      if (proxy === "editor") path = path.replace(/^\/me\//, "/");
      url.pathname = "/api/" + proxy + path;
      return fetch(url, {
        method: request.method,
        headers: request.headers,
        body: request.body === null ? undefined : await request.arrayBuffer(),
        signal: request.signal,
        cache: request.cache,
        credentials: request.credentials,
      });
    },
  });
}

export function browserData<T>(result: {
  response: Response;
  data?: T;
  error?: unknown;
}) {
  if (!result.response.ok) {
    const error = result.error;
    throw new Error(
      error &&
        typeof error === "object" &&
        "message" in error &&
        typeof error.message === "string"
        ? error.message
        : "The request could not be completed.",
    );
  }
  return result.data as T;
}
