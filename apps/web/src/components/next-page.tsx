import Link from "next/link";

export function NextPage({
  cursor,
  parameter = "cursor",
  label = "Next page",
  limit,
}: {
  cursor: string | null;
  parameter?: string;
  label?: string;
  limit?: string;
}) {
  if (!cursor) return null;
  return (
    <Link
      className="text-sky-300 underline"
      href={
        "?" +
        new URLSearchParams({
          [parameter]: cursor,
          ...(limit && { limit }),
        }).toString()
      }
    >
      {label}
    </Link>
  );
}
