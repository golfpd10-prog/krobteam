import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

// AES-256-GCM. TOKEN_ENCRYPTION_KEY must be a 32-byte key, base64-encoded
// (openssl rand -base64 32). Facebook Page access tokens are long-lived
// bearer credentials with no expiry enforcement on our side -- storing
// them in plaintext would mean a database dump alone is enough to post to
// the Owner's Facebook Page indefinitely, so every value written to
// social_accounts.access_token_ciphertext goes through this first.
const ALGORITHM = "aes-256-gcm";
const AUTH_TAG_LENGTH = 16;

function getKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();

  if (!raw) {
    throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
  }

  const key = Buffer.from(raw, "base64");

  if (key.length !== 32) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (openssl rand -base64 32)",
    );
  }

  return key;
}

export function encryptToken(plaintext: string): {
  ciphertext: string;
  iv: string;
} {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  // GCM's auth tag is required to decrypt (it's how tampering/corruption
  // gets caught) -- appended to the ciphertext itself rather than given
  // its own column since it's derived from, and only ever used alongside,
  // the ciphertext. The iv stays separate: it must be unique per
  // encryption, not secret, and decrypt needs it before touching the
  // ciphertext at all.
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: Buffer.concat([encrypted, authTag]).toString(
      "base64",
    ),
    iv: iv.toString("base64"),
  };
}

export function decryptToken(
  ciphertext: string,
  iv: string,
): string {
  const key = getKey();
  const combined = Buffer.from(ciphertext, "base64");

  const authTag = combined.subarray(
    combined.length - AUTH_TAG_LENGTH,
  );
  const encrypted = combined.subarray(
    0,
    combined.length - AUTH_TAG_LENGTH,
  );

  const decipher = createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(iv, "base64"),
  );

  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}
