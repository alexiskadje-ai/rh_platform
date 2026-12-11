const PRIVATE_KEY = /^[a-z0-9][a-z0-9/_-]{0,160}\.[a-z0-9]{2,8}$/i;

/** Stored object reference. Rejects traversal and off-site URLs. */
export function isStoredFileRef(value: string) {
  if (!value || value.length > 400) return false;
  if (value.includes("..") || value.includes("\\") || value.includes("\0")) return false;
  if (value.startsWith("private://")) return PRIVATE_KEY.test(value.slice("private://".length));
  if (value.startsWith("/uploads/")) return PRIVATE_KEY.test(value.slice("/uploads/".length));
  if (value.startsWith("s3://")) {
    const slash = value.indexOf("/", "s3://".length);
    if (slash < 0) return false;
    const bucket = value.slice("s3://".length, slash);
    const key = value.slice(slash + 1);
    return /^[a-z0-9.-]{3,80}$/i.test(bucket) && PRIVATE_KEY.test(key);
  }
  return false;
}

export function storedKey(fileUrl: string) {
  if (fileUrl.startsWith("private://")) return fileUrl.slice("private://".length);
  if (fileUrl.startsWith("/uploads/")) return fileUrl.slice("/uploads/".length);
  if (fileUrl.startsWith("s3://")) {
    const slash = fileUrl.indexOf("/", "s3://".length);
    return slash < 0 ? "" : fileUrl.slice(slash + 1);
  }
  return "";
}

/** Same-origin download. The route checks permission and forces a safe disposition. */
export function fileDownloadPath(fileUrl: string) {
  if (!isStoredFileRef(fileUrl)) return fileUrl;
  return `/api/files?ref=${encodeURIComponent(fileUrl)}`;
}
