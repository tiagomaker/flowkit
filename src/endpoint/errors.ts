/**
 * HTTP status codes understood by the WhatsApp client when it talks to a Flow endpoint.
 *
 * - `421` — the request could not be decrypted. The client re-fetches the business public key
 *   and retries, so this is the right answer after rotating keys.
 * - `427` — the `flow_token` is no longer valid. The client shows a generic error and closes the
 *   Flow (the CTA is disabled for that message).
 * - `432` — the `X-Hub-Signature-256` signature did not match the payload.
 */
export const FlowStatus = {
  DecryptionFailed: 421,
  InvalidFlowToken: 427,
  InvalidSignature: 432,
} as const;

export type FlowStatusCode = (typeof FlowStatus)[keyof typeof FlowStatus];

/** An error that maps to a specific HTTP status code in the Flow endpoint protocol. */
export class FlowEndpointError extends Error {
  readonly status: number;

  constructor(status: number, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FlowEndpointError";
    this.status = status;
  }
}

/** Thrown when the payload cannot be decrypted (wrong key, tampered data, bad format). */
export class DecryptionError extends FlowEndpointError {
  constructor(message = "Failed to decrypt the request", options?: { cause?: unknown }) {
    super(FlowStatus.DecryptionFailed, message, options);
    this.name = "DecryptionError";
  }
}

/** Throw from a handler (or `validateFlowToken`) to tell the client the token is invalid. */
export class InvalidFlowTokenError extends FlowEndpointError {
  constructor(message = "The flow token is invalid or expired") {
    super(FlowStatus.InvalidFlowToken, message);
    this.name = "InvalidFlowTokenError";
  }
}

/** Thrown when `X-Hub-Signature-256` is missing or does not match the payload. */
export class SignatureError extends FlowEndpointError {
  constructor(message = "Request signature verification failed") {
    super(FlowStatus.InvalidSignature, message);
    this.name = "SignatureError";
  }
}
