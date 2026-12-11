export type UploadScan = {
  bytes: Buffer;
  kind: string;
};

/**
 * Antivirus hook. Return a French message to reject the file, or null to accept it.
 * No scanner is wired yet: plug ClamAV (or another daemon) in here without changing callers.
 */
export async function scanUpload(_upload: UploadScan): Promise<string | null> {
  return null;
}
