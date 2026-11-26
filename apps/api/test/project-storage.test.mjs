import sharp from "sharp";
import { expect, test } from "vitest";
import { sanitizeProjectImage } from "../dist/modules/profiles/project-storage.js";
import { githubRetryAt } from "../dist/modules/github/github-client.js";

test("uses image bytes, bounds dimensions and re-encodes without EXIF", async () => {
  const input = await sharp({
    create: { width: 10, height: 12, channels: 3, background: "red" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  expect((await sharp(input).metadata()).exif).toBeDefined();
  await expect(sanitizeProjectImage(input, "image/png", 100)).rejects.toThrow();
  await expect(sanitizeProjectImage(input, "image/jpeg", 8)).rejects.toThrow();
  const output = await sanitizeProjectImage(input, "image/jpeg", 100);
  expect(await sharp(output).metadata()).toMatchObject({
    format: "webp",
    width: 12,
    height: 10,
  });
  expect((await sharp(output).metadata()).exif).toBeUndefined();
});

test("GitHub retry timing honors Retry-After and primary reset headers", () => {
  const now = 1_700_000_000_000;
  expect(githubRetryAt(new Headers({ "retry-after": "12" }), now)).toBe(
    now + 12_000,
  );
  expect(
    githubRetryAt(
      new Headers({
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": "1700000030",
      }),
      now,
    ),
  ).toBe(now + 30_000);
});
