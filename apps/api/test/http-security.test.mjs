import { expect, test } from "vitest";
import { routeClass } from "../dist/security/route-limits.js";
import { cleanPlainText } from "../dist/security/plain-text.js";
import { readSizedUpload } from "../dist/modules/profiles/project-storage.js";

test("route classes have independent buckets and ignore URL casing", () => {
  expect(routeClass("/AUTH/verify", "POST")).toBe("auth");
  expect(routeClass("/me/privacy/export", "GET")).toBe("privacy");
  expect(
    routeClass("/me/projects/project/uploads/ticket/complete", "POST"),
  ).toBe("uploads");
  expect(routeClass("/me/profile", "GET")).toBe("reads");
  expect(routeClass("/me/profile", "PUT")).toBe("writes");
  expect(routeClass("/health", "GET")).toBeNull();
});

test("plain text sanitizing strips control bytes and preserves text markup", () => {
  expect(cleanPlainText("text\0<b>literal</b>\n\t\u007F👍")).toBe(
    "text<b>literal</b>\n\t👍",
  );
});

test("upload reads stop at the promised byte limit and reject truncated bodies", async () => {
  let cancelled = false;
  const overflow = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(readSizedUpload(overflow, 2)).rejects.toThrow("Size mismatch");
  expect(cancelled).toBe(true);
  const complete = () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3]));
        controller.close();
      },
    });
  expect(await readSizedUpload(complete(), 3)).toEqual(Buffer.from([1, 2, 3]));
  await expect(readSizedUpload(complete(), 4)).rejects.toThrow("Size mismatch");
});
