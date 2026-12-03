import Link from "next/link";

export function NextPage({
  cursor,
  parameter = "cursor",
  label = "Next page",
}: {
  cursor: string | null;
  parameter?: string;
  label?: string;
}) {
  if (!cursor) return null;
  return (
    <Link
      className="text-sky-300 underline"
      href={"?" + new URLSearchParams({ [parameter]: cursor }).toString()}
    >
      {label}
    </Link>
  );
}
