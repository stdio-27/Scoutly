import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import {
  DeleteObjectCommand,
  paginateListObjectsV2,
  S3Client,
} from "@aws-sdk/client-s3";
import { loadConfig } from "../dist/config.js";

const managedKey =
  /^(?:pending\/[a-f0-9-]{36}|project-images\/[a-f0-9-]{36}\.webp)$/;
const hour = 3600000;

export function auditOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      delete: { type: "boolean" },
      "confirm-delete": { type: "boolean" },
      "min-age-hours": { type: "string" },
    },
  });
  const age = values["min-age-hours"] ?? "24";
  if (
    !/^\d+$/.test(age) ||
    !Number.isSafeInteger(Number(age)) ||
    Number(age) < 24
  )
    throw new Error("Minimum object age must be at least 24 hours.");
  if (values.delete && (!values["confirm-delete"] || !values["min-age-hours"]))
    throw new Error(
      "Deletion requires --confirm-delete and explicit --min-age-hours.",
    );
  return { remove: Boolean(values.delete), minimumAge: Number(age) * hour };
}

async function references(db) {
  const { rows } = await db.query(`
    SELECT media.key, 'expected' AS kind FROM public.projects p
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(p.media)='array' THEN p.media ELSE '[]'::jsonb END
    ) media(key)
    UNION
    SELECT object_key, 'expected' FROM public.project_uploads WHERE object_key IS NOT NULL
    UNION
    SELECT 'pending/' || id, 'pending' FROM public.project_uploads WHERE expires_at > clock_timestamp() AND object_key IS NULL
    UNION
    SELECT 'pending/' || upload_id, 'manifest' FROM public.account_upload_assets
    UNION
    SELECT 'project-images/' || upload_id || '.webp', 'manifest' FROM public.account_upload_assets
  `);
  return rows;
}

export async function auditStorage(
  db,
  client,
  bucket,
  options,
  now = Date.now(),
) {
  const objects = new Map();
  for await (const page of paginateListObjectsV2(
    { client },
    { Bucket: bucket },
  )) {
    for (const object of page.Contents ?? []) objects.set(object.Key, object);
  }

  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL row_security = off");
    if (options.remove) {
      await db.query("SET LOCAL lock_timeout = '5s'");
      await db.query(
        "LOCK TABLE public.projects, public.project_uploads, public.account_upload_assets IN SHARE MODE",
      );
    }
    const rows = await references(db);
    const protectedKeys = new Set(rows.map(({ key }) => key));
    const unreferenced = [...objects.keys()]
      .filter((key) => !protectedKeys.has(key))
      .sort();
    const missing = rows
      .filter(({ key, kind }) => kind === "expected" && !objects.has(key))
      .map(({ key }) => key)
      .sort();
    const pending = rows
      .filter(({ key, kind }) => kind === "pending" && !objects.has(key))
      .map(({ key }) => key)
      .sort();
    const deleted = [];
    if (options.remove) {
      for (const key of unreferenced) {
        const object = objects.get(key);
        if (
          !managedKey.test(key) ||
          !object.ETag ||
          !object.LastModified ||
          now - object.LastModified.getTime() < options.minimumAge
        )
          continue;
        try {
          await client.send(
            new DeleteObjectCommand({
              Bucket: bucket,
              Key: key,
              IfMatch: object.ETag,
            }),
          );
          deleted.push(key);
        } catch (error) {
          if (error.$metadata?.httpStatusCode !== 412) throw error;
        }
      }
    }
    await db.query("COMMIT");
    return { dryRun: !options.remove, unreferenced, missing, pending, deleted };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const options = auditOptions(process.argv.slice(2));
  const path = new URL("../../../.env", import.meta.url);
  if (existsSync(path)) process.loadEnvFile(path);
  if (!process.env.DATABASE_ADMIN_URL)
    throw new Error(
      "Set DATABASE_ADMIN_URL to the maintenance connection for this bucket.",
    );
  const config = loadConfig();
  const db = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  const client = new S3Client({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  try {
    await db.connect();
    console.log(
      JSON.stringify(
        await auditStorage(db, client, config.S3_BUCKET, options),
        null,
        2,
      ),
    );
  } finally {
    client.destroy();
    await db.end();
  }
}
