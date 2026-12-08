import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { z } from "zod";
import { loadConfig } from "../../config";

export const githubAccount = z.object({
  id: z.number().int().positive(),
  login: z.string().regex(/^[a-zA-Z0-9-]{1,39}$/),
});
export const repository = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  description: z.string().nullable(),
  html_url: z.url({ protocol: /^https$/ }),
  language: z.string().nullable(),
  topics: z.array(z.string()).default([]),
  stargazers_count: z.number().int(),
  pushed_at: z.string().nullable(),
  fork: z.boolean(),
  archived: z.boolean(),
  private: z.boolean(),
  owner: githubAccount,
});
export type GitHubAccount = z.infer<typeof githubAccount>;
export type Repository = z.infer<typeof repository>;

export class GitHubRateLimit extends Error {
  constructor(readonly retryAt: number) {
    super("GitHub rate limit reached");
  }
}

export function githubRetryAt(headers: Headers, now = Date.now()) {
  const retry = headers.get("retry-after");
  if (retry !== null) {
    const seconds = Number(retry);
    const timestamp = Number.isFinite(seconds)
      ? now + seconds * 1000
      : Date.parse(retry);
    if (Number.isFinite(timestamp)) return Math.max(now + 1000, timestamp);
  }
  if (headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
    if (reset > now) return reset;
  }
  return now + 60_000;
}

export abstract class GitHubClient {
  abstract authorizationUrl(
    state: string,
    challenge: string,
    redirect: string,
  ): string;
  abstract verifyOwnership(
    code: string,
    verifier: string,
    redirect: string,
  ): Promise<GitHubAccount>;
  abstract languages(repo: Repository): Promise<string[]>;
  abstract repositories(account: GitHubAccount): Promise<Repository[]>;
}

@Injectable()
export class HttpGitHubClient extends GitHubClient {
  private readonly config = loadConfig();
  private readonly testOrigin =
    this.config.NODE_ENV === "test"
      ? this.config.GITHUB_TEST_ORIGIN
      : undefined;

  private publicToken() {
    if (!this.config.GITHUB_SERVER_TOKEN)
      throw new ServiceUnavailableException("GitHub import is unavailable");
    return this.config.GITHUB_SERVER_TOKEN;
  }

  private oauth() {
    const { GITHUB_CLIENT_ID: id, GITHUB_CLIENT_SECRET: secret } = this.config;
    if (!id || !secret)
      throw new ServiceUnavailableException("GitHub connection is unavailable");
    return { id, secret };
  }

  authorizationUrl(state: string, challenge: string, redirect: string) {
    this.publicToken();
    const { id } = this.oauth();
    const url = new URL(
      "/login/oauth/authorize",
      this.testOrigin ?? "https://github.com",
    );
    url.search = new URLSearchParams({
      client_id: id,
      redirect_uri: redirect,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    return url.href;
  }

  private async api(path: string, token?: string) {
    const response = await fetch(
      new URL(path, this.testOrigin ?? "https://api.github.com"),
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "Scoutly",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        redirect: "error",
        signal: AbortSignal.timeout(7000),
      },
    );
    if (
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.has("retry-after") ||
          response.headers.get("x-ratelimit-remaining") === "0"))
    )
      throw new GitHubRateLimit(githubRetryAt(response.headers));
    if (response.status === 403) {
      const failure = await response.json().catch(() => null);
      const message = z.object({ message: z.string() }).safeParse(failure);
      if (message.success && /rate limit/i.test(message.data.message))
        throw new GitHubRateLimit(githubRetryAt(response.headers));
    }
    if (!response.ok) throw new Error("GitHub request failed");
    return response;
  }

  async verifyOwnership(code: string, verifier: string, redirect: string) {
    const { id, secret } = this.oauth();
    const response = await fetch(
      new URL(
        "/login/oauth/access_token",
        this.testOrigin ?? "https://github.com",
      ),
      {
        method: "POST",
        headers: { Accept: "application/json" },
        redirect: "error",
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          code,
          code_verifier: verifier,
          redirect_uri: redirect,
        }),
        signal: AbortSignal.timeout(7000),
      },
    );
    const token =
      response.ok &&
      z
        .object({ access_token: z.string().min(1) })
        .safeParse(await response.json());
    if (!token || !token.success)
      throw new Error("GitHub could not verify this connection");
    return githubAccount.parse(
      await (await this.api("/user", token.data.access_token)).json(),
    );
  }

  async languages(repo: Repository) {
    const path =
      "/repos/" +
      encodeURIComponent(repo.owner.login) +
      "/" +
      encodeURIComponent(repo.name) +
      "/languages";
    return Object.keys(
      z
        .record(z.string(), z.number())
        .parse(await (await this.api(path, this.publicToken())).json()),
    );
  }

  async repositories(account: GitHubAccount) {
    const results: Repository[] = [];
    for (let page = 1; ; page++) {
      const response = await this.api(
        "/users/" +
          encodeURIComponent(account.login) +
          "/repos?type=owner&per_page=100&page=" +
          page,
        this.publicToken(),
      );
      const items = z.array(repository).parse(await response.json());
      results.push(
        ...items.filter(
          (item) => !item.private && item.owner.id === account.id,
        ),
      );
      if (!response.headers.get("link")?.includes('rel="next"')) return results;
    }
  }
}
