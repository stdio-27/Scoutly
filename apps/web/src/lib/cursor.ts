export type CursorParams = Promise<
  Record<string, string | string[] | undefined>
>;

export function cursorPath(
  path: string,
  cursor: string | string[] | undefined,
) {
  return typeof cursor === "string"
    ? path + "?cursor=" + encodeURIComponent(cursor)
    : path;
}
