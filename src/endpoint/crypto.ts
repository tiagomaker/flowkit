import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { DecryptionError, InvalidFlowTokenError, SignatureError } from "./errors.js";

/** The JSON body WhatsApp POSTs to a Flow endpoint. */
export interface EncryptedFlowRequest {
  /** AES-GCM ciphertext of the request JSON, followed by the 16-byte auth tag (base64). */
  encrypted_flow_data: string;
  /** The 128-bit AES key, encrypted with RSA-OAEP (SHA-256) using the business public key (base64). */
  encrypted_aes_key: string;
  /** The 16-byte initialization vector (base64). */
  initial_vector: string;
}

/** The result of decrypting a request: the payload plus the material needed to encrypt the reply. */
export interface DecryptedFlowRequest<T = unknown> {
  payload: T;
  aesKey: Buffer;
  iv: Buffer;
}

const AES_ALGORITHM = "aes-128-gcm";
const TAG_LENGTH = 16;

/** Accepts a PEM string, a Buffer, or an existing KeyObject and returns a private KeyObject. */
export function loadPrivateKey(key: string | Buffer | KeyObject, passphrase?: string): KeyObject {
  if (!(typeof key === "string" || Buffer.isBuffer(key))) {
    if (key.type !== "private") throw new Error("Expected a private KeyObject");
    return key;
  }
  const pem = typeof key === "string" ? normalizePem(key) : key;
  try {
    return createPrivateKey(passphrase ? { key: pem, passphrase } : { key: pem });
  } catch (cause) {
    throw new Error(
      "Could not load the Flow endpoint private key. Check the PEM contents and the passphrase.",
      { cause },
    );
  }
}

/** Environment variables often store PEMs with literal `\n` sequences; restore real newlines. */
export function normalizePem(pem: string): string {
  return pem.includes("\\n") ? pem.replace(/\\n/g, "\n") : pem;
}

function isEncryptedRequest(body: unknown): body is EncryptedFlowRequest {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.encrypted_flow_data === "string" &&
    typeof b.encrypted_aes_key === "string" &&
    typeof b.initial_vector === "string"
  );
}

/**
 * Decrypts a Flow endpoint request.
 *
 * 1. RSA-OAEP (SHA-256) unwraps the per-request AES key with the business private key.
 * 2. AES-128-GCM decrypts `encrypted_flow_data`; its last 16 bytes are the auth tag.
 *
 * @throws {DecryptionError} on any failure — answer with HTTP 421 so the client refreshes the key.
 */
export function decryptRequest<T = unknown>(
  body: unknown,
  privateKey: KeyObject,
): DecryptedFlowRequest<T> {
  if (!isEncryptedRequest(body)) {
    throw new DecryptionError(
      "Request body is missing encrypted_flow_data, encrypted_aes_key or initial_vector",
    );
  }

  let aesKey: Buffer;
  try {
    aesKey = privateDecrypt(
      { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      Buffer.from(body.encrypted_aes_key, "base64"),
    );
  } catch (cause) {
    throw new DecryptionError(
      "Failed to decrypt the AES key. Is the uploaded public key paired with this private key?",
      { cause },
    );
  }

  const data = Buffer.from(body.encrypted_flow_data, "base64");
  const iv = Buffer.from(body.initial_vector, "base64");
  if (data.length <= TAG_LENGTH) throw new DecryptionError("encrypted_flow_data is too short");

  try {
    const decipher = createDecipheriv(AES_ALGORITHM, aesKey, iv);
    decipher.setAuthTag(data.subarray(-TAG_LENGTH));
    const plaintext = Buffer.concat([
      decipher.update(data.subarray(0, -TAG_LENGTH)),
      decipher.final(),
    ]).toString("utf8");
    return { payload: JSON.parse(plaintext) as T, aesKey, iv };
  } catch (cause) {
    throw new DecryptionError("Failed to decrypt encrypted_flow_data", { cause });
  }
}

/** Returns a copy of the IV with every bit inverted, as required for responses. */
export function flipIv(iv: Buffer): Buffer {
  const flipped = Buffer.allocUnsafe(iv.length);
  for (let i = 0; i < iv.length; i++) flipped[i] = ~iv[i]! & 0xff;
  return flipped;
}

/**
 * Encrypts a response with the request's AES key and the bit-flipped IV.
 * The result is base64 text, to be sent as the raw `text/plain` response body.
 */
export function encryptResponse(response: unknown, aesKey: Buffer, iv: Buffer): string {
  const cipher = createCipheriv(AES_ALGORITHM, aesKey, flipIv(iv));
  return Buffer.concat([
    cipher.update(JSON.stringify(response), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}

/**
 * Verifies the `X-Hub-Signature-256` header (`sha256=<hex HMAC of the raw body>` keyed with the
 * Meta app secret) in constant time.
 *
 * @throws {SignatureError} when the header is missing or does not match.
 */
export function verifySignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  appSecret: string | readonly string[],
): void {
  if (!signatureHeader) throw new SignatureError("Missing X-Hub-Signature-256 header");
  const received = Buffer.from(
    signatureHeader.startsWith("sha256=")
      ? signatureHeader.slice("sha256=".length)
      : signatureHeader,
    "hex",
  );
  // Several secrets are accepted so an app secret can be rotated without downtime.
  for (const secret of secrets(appSecret)) {
    const expected = createHmac("sha256", secret).update(rawBody).digest();
    if (received.length === expected.length && timingSafeEqual(received, expected)) return;
  }
  throw new SignatureError();
}

function secrets(appSecret: string | readonly string[]): string[] {
  const list = (typeof appSecret === "string" ? [appSecret] : [...appSecret]).filter(Boolean);
  if (list.length === 0) throw new Error("appSecret must not be empty");
  return list;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * Verifies the `flow_token_signature` JWT (HS256, signed with the Meta app secret) that WhatsApp
 * sends with Flow JSON 7.3+ and `data_api_version` 4.0+, and checks that it carries `flowToken`.
 *
 * @returns the decoded JWT claims.
 * @throws {InvalidFlowTokenError} when the JWT is malformed, expired, forged or for another token.
 */
export function verifyFlowTokenSignature(
  jwt: string,
  appSecret: string | readonly string[],
  flowToken?: string,
): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new InvalidFlowTokenError("flow_token_signature is not a JWT");
  const [h, p, sig] = parts as [string, string, string];
  let header: { alg?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch {
    throw new InvalidFlowTokenError("flow_token_signature is not a valid JWT");
  }
  if (header.alg !== "HS256") {
    throw new InvalidFlowTokenError(`Unsupported flow_token_signature algorithm "${header.alg}"`);
  }
  const received = Buffer.from(sig, "base64url");
  const valid = secrets(appSecret).some((secret) => {
    const expected = createHmac("sha256", secret).update(`${h}.${p}`).digest();
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
  if (!valid) throw new InvalidFlowTokenError("flow_token_signature verification failed");
  if (typeof claims.exp === "number" && claims.exp * 1000 < Date.now()) {
    throw new InvalidFlowTokenError("flow_token_signature has expired");
  }
  if (flowToken !== undefined && typeof claims.flow_token === "string") {
    if (claims.flow_token !== flowToken) {
      throw new InvalidFlowTokenError("flow_token_signature was issued for another flow_token");
    }
  }
  return claims;
}

/** Creates an HS256 JWT like the one WhatsApp sends as `flow_token_signature`. For tests. */
export function signFlowToken(
  flowToken: string,
  appSecret: string,
  claims: Record<string, unknown> = {},
): string {
  const h = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = base64url(JSON.stringify({ flow_token: flowToken, ...claims }));
  const sig = createHmac("sha256", appSecret).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${sig}`;
}

/** Computes the `X-Hub-Signature-256` header value for a body. Useful in tests and simulators. */
export function signPayload(rawBody: string | Buffer, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}

export interface GeneratedKeyPair {
  /** SPKI PEM — upload this to WhatsApp (`flowkit keys upload`). */
  publicKey: string;
  /** PKCS#8 PEM, encrypted with the passphrase when one is given. Keep it secret. */
  privateKey: string;
}

/** Generates a 2048-bit RSA key pair suitable for WhatsApp Flows endpoint encryption. */
export function generateKeyPair(passphrase?: string): GeneratedKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: passphrase
      ? { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase }
      : { type: "pkcs8", format: "pem" },
  });
  return { publicKey, privateKey };
}

/** Derives the public key PEM from a private key. */
export function publicKeyFromPrivate(privateKey: KeyObject): string {
  return createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
}

/**
 * Plays the role of the WhatsApp client: encrypts a request for an endpoint and decrypts its
 * response. Use it to unit-test your endpoint without a phone.
 */
export function createClientCipher(publicKey: string | KeyObject) {
  const key = typeof publicKey === "string" ? createPublicKey(normalizePem(publicKey)) : publicKey;
  return {
    encrypt(payload: unknown): { body: EncryptedFlowRequest; aesKey: Buffer; iv: Buffer } {
      const aesKey = randomBytes(16);
      const iv = randomBytes(16);
      const cipher = createCipheriv(AES_ALGORITHM, aesKey, iv);
      const data = Buffer.concat([
        cipher.update(JSON.stringify(payload), "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      const encryptedKey = publicEncrypt(
        { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
        aesKey,
      );
      return {
        body: {
          encrypted_flow_data: data.toString("base64"),
          encrypted_aes_key: encryptedKey.toString("base64"),
          initial_vector: iv.toString("base64"),
        },
        aesKey,
        iv,
      };
    },
    decrypt<T = unknown>(responseBody: string, aesKey: Buffer, iv: Buffer): T {
      const data = Buffer.from(responseBody, "base64");
      const decipher = createDecipheriv(AES_ALGORITHM, aesKey, flipIv(iv));
      decipher.setAuthTag(data.subarray(-TAG_LENGTH));
      const plaintext = Buffer.concat([
        decipher.update(data.subarray(0, -TAG_LENGTH)),
        decipher.final(),
      ]).toString("utf8");
      return JSON.parse(plaintext) as T;
    },
  };
}
