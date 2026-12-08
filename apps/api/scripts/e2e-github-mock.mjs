import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

export async function startGitHubMock() {
  const accessToken = randomUUID();
  const account = { id: 12001, login: "scoutly-fixture" };
  const repos = ["work", "fork", "archived"].map((name, index) => ({
    id: 12010 + index,
    name,
    description: "Synthetic GitHub repository",
    html_url: "https://github.com/scoutly-fixture/" + name,
    language: "TypeScript",
    topics: [],
    stargazers_count: 0,
    pushed_at: null,
    fork: name === "fork",
    archived: name === "archived",
    private: false,
    owner: account,
  }));
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/login/oauth/authorize") {
      const redirect = new URL(url.searchParams.get("redirect_uri"));
      if (
        redirect.origin !== "http://127.0.0.1:3311" &&
        redirect.origin !== "http://127.0.0.1:3310"
      ) {
        response.writeHead(400).end();
        return;
      }
      redirect.searchParams.set("state", url.searchParams.get("state"));
      redirect.searchParams.set("code", "synthetic-code");
      response.writeHead(302, { Location: redirect.href }).end();
      return;
    }
    const data = {
      "/login/oauth/access_token": { access_token: accessToken },
      "/user": account,
      "/users/scoutly-fixture/repos": repos,
      "/repos/scoutly-fixture/work/languages": { TypeScript: 1200 },
    }[url.pathname];
    response.writeHead(data ? 200 : 404, {
      "Content-Type": "application/json",
    });
    response.end(JSON.stringify(data ?? {}));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    close: () => server.close(),
  };
}
