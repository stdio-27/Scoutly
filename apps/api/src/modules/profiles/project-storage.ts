import {
  BadRequestException,
  Injectable,
  type OnModuleDestroy,
} from "@nestjs/common";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import sharp from "sharp";
import { loadConfig } from "../../config";

export const maxUploadBytes = 5 * 1024 * 1024;
export const mimeTypes = ["image/png", "image/jpeg", "image/webp"] as const;

export async function readSizedUpload(
  stream: ReadableStream<Uint8Array>,
  expected: number,
) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > expected || size > maxUploadBytes) {
        await reader.cancel();
        throw new Error("Size mismatch");
      }
      chunks.push(result.value);
    }
    if (size !== expected) throw new Error("Size mismatch");
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

function sniff(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
    return "image/jpeg";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export async function sanitizeProjectImage(
  bytes: Buffer,
  expected: string,
  dimension: number,
) {
  if (
    !bytes.length ||
    bytes.length > maxUploadBytes ||
    sniff(bytes) !== expected
  )
    throw new BadRequestException("Upload a valid PNG, JPEG or WebP image");
  try {
    const image = sharp(bytes, {
      limitInputPixels: dimension * dimension,
      failOn: "warning",
    });
    const meta = await image.metadata();
    if (
      !meta.width ||
      !meta.height ||
      meta.width > dimension ||
      meta.height > dimension ||
      (meta.pages ?? 1) !== 1
    )
      throw new Error("Unsupported dimensions");
    const output = await image.autoOrient().webp().toBuffer();
    if (output.length > maxUploadBytes)
      throw new Error("Processed image too large");
    return output;
  } catch {
    throw new BadRequestException(
      "The image could not be processed within the size and dimension limits",
    );
  }
}

@Injectable()
export class ProjectStorage implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly bucket = this.config.S3_BUCKET;
  private readonly client = new S3Client({
    endpoint: this.config.S3_ENDPOINT,
    region: this.config.S3_REGION,
    forcePathStyle: this.config.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: this.config.S3_ACCESS_KEY_ID,
      secretAccessKey: this.config.S3_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  signUpload(key: string, mimeType: string, size: number) {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: mimeType,
        ContentLength: size,
      }),
      {
        expiresIn: 300,
        signableHeaders: new Set(["content-type", "content-length"]),
      },
    );
  }

  signRead(key: string) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: 300 },
    );
  }

  async purgeUpload(id: string) {
    for (const key of ["pending/" + id, "project-images/" + id + ".webp"]) {
      try {
        await this.client.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        );
      } catch {
        throw new Error("Account upload purge failed");
      }
    }
  }

  async verify(pending: string, final: string, mimeType: string, size: number) {
    let bytes: Buffer;
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: pending }),
      );
      if (
        !result.Body ||
        result.ContentLength !== size ||
        size > maxUploadBytes
      ) {
        if (result.Body && "destroy" in result.Body) result.Body.destroy();
        throw new Error("Size mismatch");
      }
      bytes = await readSizedUpload(result.Body.transformToWebStream(), size);
    } catch {
      throw new BadRequestException(
        "The uploaded file is missing or has a different size",
      );
    }
    const output = await sanitizeProjectImage(
      bytes,
      mimeType,
      this.config.IMAGE_MAX_DIMENSION,
    );
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: final,
        Body: output,
        ContentType: "image/webp",
      }),
    );
  }

  onModuleDestroy() {
    this.client.destroy();
  }
}
