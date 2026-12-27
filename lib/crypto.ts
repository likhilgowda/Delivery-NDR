import crypto from "crypto";

function getEncryptionSecret(): Buffer {
  const raw =
    process.env.APP_SECRET ||
    process.env.CRON_SECRET ||
    "dellivery-ndr-fallback-dev-secret-key";
  return crypto.createHash("sha256").update(raw).digest();
}

export function hashTmsKey(tmsApiKey: string): string {
  return crypto.createHash("sha256").update(tmsApiKey).digest("hex");
}

export function encryptTmsKey(tmsApiKey: string): string {
  const key = getEncryptionSecret();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(tmsApiKey, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptTmsKey(encryptedPayload: string): string {
  const parts = encryptedPayload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted TMS key format");
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getEncryptionSecret();
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const data = Buffer.from(dataHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}
