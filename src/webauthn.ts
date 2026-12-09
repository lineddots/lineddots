// WebAuthn bridge. The server sends its options as JSON with base64url strings;
// the browser API wants ArrayBuffers. Only the fields the server checks are sent
// back, plus the transports hint that helps it choose an authenticator next time.

export type PasskeyInfo = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
};

export type PasskeyCreationOptions = {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[];
  timeout?: number;
  attestation?: AttestationConveyancePreference;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  excludeCredentials?: { type: 'public-key'; id: string }[];
};

export type PasskeyRequestOptions = {
  challenge: string;
  rpId: string;
  timeout?: number;
  userVerification?: UserVerificationRequirement;
  allowCredentials?: { type: 'public-key'; id: string }[];
};

export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    !!navigator.credentials &&
    typeof navigator.credentials.create === 'function'
  );
}

const toBuf = (s: string): ArrayBuffer => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
};

const toB64url = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// Register this device as a passkey for the signed-in account.
export async function registerPasskey(options: PasskeyCreationOptions): Promise<unknown> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: toBuf(options.challenge),
      rp: options.rp,
      user: {
        id: toBuf(options.user.id),
        name: options.user.name,
        displayName: options.user.displayName,
      },
      pubKeyCredParams: options.pubKeyCredParams,
      timeout: options.timeout,
      attestation: options.attestation,
      authenticatorSelection: options.authenticatorSelection,
      excludeCredentials: options.excludeCredentials?.map((c) => ({
        type: 'public-key' as const,
        id: toBuf(c.id),
      })),
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  const att = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: toB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: toB64url(att.clientDataJSON),
      attestationObject: toB64url(att.attestationObject),
      transports: typeof att.getTransports === 'function' ? att.getTransports() : [],
    },
  };
}

// Sign in with an existing passkey. An empty allowCredentials lets the
// authenticator pick the account (discoverable credential).
export async function assertPasskey(options: PasskeyRequestOptions): Promise<unknown> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: toBuf(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: options.userVerification,
      allowCredentials: options.allowCredentials?.map((c) => ({
        type: 'public-key' as const,
        id: toBuf(c.id),
      })),
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  const res = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: toB64url(res.clientDataJSON),
      authenticatorData: toB64url(res.authenticatorData),
      signature: toB64url(res.signature),
      userHandle: res.userHandle ? toB64url(res.userHandle) : undefined,
    },
  };
}

// Why a ceremony threw: the user dismissed the prompt, or it failed outright.
export function passkeyErrorText(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError' || name === 'cancelled') {
    return 'Passkey cancelled.';
  }
  if (name === 'SecurityError') return 'This page cannot use passkeys.';
  if (name === 'InvalidStateError') return 'That passkey is already registered here.';
  return 'The passkey did not work. Try again.';
}
