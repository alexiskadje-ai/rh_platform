import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { setDefaultResultOrder } from "node:dns";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { fileDownloadPath } from "@/lib/security/file-ref";
import {
  acceptUpload,
  policyForFolder,
  UploadRejected,
  type AcceptedUpload,
} from "@/lib/security/uploads";

const PRIVATE_ROOT = path.join(process.cwd(), "storage", "private");
const LEGACY_ROOT = path.join(process.cwd(), "public", "uploads");

function s3Config() {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY?.trim();
  const secretAccessKey = process.env.S3_SECRET_KEY?.trim();
  const bucket = process.env.S3_BUCKET?.trim();
  const region = process.env.S3_REGION?.trim() || "auto";
  return { endpoint, accessKeyId, secretAccessKey, bucket, region };
}

export function isS3Enabled() {
  const { endpoint, accessKeyId, secretAccessKey, bucket } = s3Config();
  return Boolean(endpoint && accessKeyId && secretAccessKey && bucket);
}

export function assertStorageConfig() {
  if (process.env.NODE_ENV === "production" && !isS3Enabled()) {
    throw new Error(
      "Stockage S3/R2 obligatoire en production (S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET).",
    );
  }
}

let client: S3Client | null = null;

function getS3() {
  if (!isS3Enabled()) {
    throw new Error("S3 n'est pas configuré.");
  }
  if (!client) {
    const { endpoint, accessKeyId, secretAccessKey, region } = s3Config();
    // This network's IPv6 route to R2 aborts the TLS handshake. IPv4 succeeds.
    setDefaultResultOrder("ipv4first");
    client = new S3Client({
      region,
      endpoint,
      credentials: { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! },
      forcePathStyle: true,
    });
  }
  return client;
}

export function buildObjectKey(folder: string, extension: string) {
  const ext = extension.startsWith(".") ? extension : `.${extension}`;
  if (!/^\.[a-z0-9]{2,8}$/.test(ext)) {
    throw new UploadRejected("Extension invalide.");
  }
  if (!/^[a-z0-9][a-z0-9/_-]{0,80}$/.test(folder)) {
    throw new UploadRejected("Dossier invalide.");
  }
  return `${folder}/${randomBytes(16).toString("hex")}${ext}`;
}

function storedUrlFromKey(key: string) {
  if (isS3Enabled()) return `s3://${s3Config().bucket}/${key}`;
  return `private://${key}`;
}

export function isS3Stored(fileUrl: string) {
  return fileUrl.startsWith("s3://");
}

async function writeAccepted(folder: string, accepted: AcceptedUpload) {
  const key = buildObjectKey(folder, accepted.extension);
  const disposition =
    accepted.kind === "pdf" || accepted.kind === "docx" ? "attachment" : "inline";
  if (isS3Enabled()) {
    await getS3().send(
      new PutObjectCommand({
        Bucket: s3Config().bucket,
        Key: key,
        Body: accepted.bytes,
        ContentType: accepted.contentType,
        ContentDisposition: `${disposition}; filename="fichier${accepted.extension}"`,
      }),
    );
    return storedUrlFromKey(key);
  }
  const absolute = path.join(PRIVATE_ROOT, key);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, accepted.bytes);
  return storedUrlFromKey(key);
}

export async function saveBuffer(
  folder: string,
  _filename: string,
  bytes: Buffer,
  _contentType: string,
) {
  const accepted = await acceptUpload(bytes, "document");
  if (!accepted.ok) throw new UploadRejected(accepted.message);
  return writeAccepted(folder, accepted);
}

export async function saveUpload(folder: string, file: File) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const accepted = await acceptUpload(bytes, policyForFolder(folder));
  if (!accepted.ok) throw new UploadRejected(accepted.message);
  return writeAccepted(folder, accepted);
}

export async function createPresignedUpload(input: {
  folder: string;
  filename: string;
  contentType: string;
}) {
  const extension = input.contentType === "video/webm" ? ".webm" : ".mp4";
  const key = buildObjectKey(input.folder, extension);
  if (!isS3Enabled()) {
    return {
      mode: "local" as const,
      key,
      fileUrl: storedUrlFromKey(key),
      uploadUrl: "",
    };
  }
  const uploadUrl = await getSignedUrl(
    getS3(),
    new PutObjectCommand({
      Bucket: s3Config().bucket,
      Key: key,
      ContentType: input.contentType,
    }),
    { expiresIn: 60 * 10 },
  );
  return {
    mode: "s3" as const,
    key,
    fileUrl: storedUrlFromKey(key),
    uploadUrl,
  };
}

export async function displayUploadUrl(fileUrl: string | null | undefined) {
  const value = fileUrl?.trim() ?? "";
  if (!value) return null;
  return fileDownloadPath(value);
}

function isVideoKey(fileUrl: string) {
  return fileUrl.includes("/courses/videos/");
}

export async function createPresignedDownload(fileUrl: string) {
  if (!(isVideoKey(fileUrl) && isS3Stored(fileUrl))) {
    return fileDownloadPath(fileUrl);
  }
  const key = fileUrl.replace(/^s3:\/\/[^/]+\//, "");
  const webm = key.endsWith(".webm");
  return getSignedUrl(
    getS3(),
    new GetObjectCommand({
      Bucket: s3Config().bucket,
      Key: key,
      ResponseContentType: webm ? "video/webm" : "video/mp4",
      ResponseContentDisposition: `inline; filename="${webm ? "video.webm" : "video.mp4"}"`,
    }),
    { expiresIn: 60 * 10 },
  );
}

function resolveInside(root: string, key: string) {
  const absolute = path.resolve(root, key);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (absolute !== root && !absolute.startsWith(prefix)) {
    throw new Error("Fichier introuvable.");
  }
  return absolute;
}

export function resolveUploadPath(fileUrl: string) {
  if (fileUrl.startsWith("private://")) {
    return resolveInside(PRIVATE_ROOT, fileUrl.slice("private://".length));
  }
  if (fileUrl.startsWith("/uploads/")) {
    return resolveInside(LEGACY_ROOT, fileUrl.slice("/uploads/".length));
  }
  throw new Error("Fichier introuvable.");
}

export async function readUploadBuffer(fileUrl: string) {
  if (isS3Stored(fileUrl)) {
    const key = fileUrl.replace(/^s3:\/\/[^/]+\//, "");
    const response = await getS3().send(
      new GetObjectCommand({ Bucket: s3Config().bucket, Key: key }),
    );
    return Buffer.from(await response.Body!.transformToByteArray());
  }
  return readFile(resolveUploadPath(fileUrl));
}
