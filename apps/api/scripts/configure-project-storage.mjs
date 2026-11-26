import { readFile } from "node:fs/promises";
import {
  CreateBucketCommand,
  GetBucketLifecycleConfigurationCommand,
  HeadBucketCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { loadConfig } from "../dist/config.js";

const config = loadConfig();
const client = new S3Client({
  endpoint: config.S3_ENDPOINT,
  region: config.S3_REGION,
  forcePathStyle: config.S3_FORCE_PATH_STYLE,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});
const Bucket = config.S3_BUCKET;
try {
  try {
    await client.send(new HeadBucketCommand({ Bucket }));
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    await client.send(new CreateBucketCommand({ Bucket }));
  }

  const manifest = JSON.parse(
    await readFile(
      new URL("../../../infra/minio/pending-lifecycle.json", import.meta.url),
      "utf8",
    ),
  );
  let rules = [];
  try {
    rules =
      (
        await client.send(
          new GetBucketLifecycleConfigurationCommand({ Bucket }),
        )
      ).Rules ?? [];
  } catch (error) {
    if (
      error.name !== "NoSuchLifecycleConfiguration" &&
      error.$metadata?.httpStatusCode !== 404
    )
      throw error;
  }
  await client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket,
      LifecycleConfiguration: {
        Rules: [
          ...rules.filter((rule) => rule.ID !== manifest.Rules[0].ID),
          ...manifest.Rules,
        ],
      },
    }),
  );
  console.log("Project image bucket and pending lifecycle rule configured.");
} finally {
  client.destroy();
}
