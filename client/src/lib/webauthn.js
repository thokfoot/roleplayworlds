/**
 * Browser-side WebAuthn helpers.
 *
 * The authenticator creates and keeps the private key on the user's own device.
 * This module only converts between the server's base64url JSON and the
 * ArrayBuffers `navigator.credentials` expects, then serialises the result.
 */

export function fromBase64Url(value) {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function toBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function passkeysSupported() {
  return typeof window !== 'undefined'
    && Boolean(window.PublicKeyCredential)
    && Boolean(navigator.credentials?.create);
}

function serializeCredential(credential) {
  const response = credential.response || {};
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      ...(response.attestationObject
        ? { attestationObject: toBase64Url(response.attestationObject) }
        : {}),
      ...(response.authenticatorData
        ? { authenticatorData: toBase64Url(response.authenticatorData) }
        : {}),
      ...(response.signature ? { signature: toBase64Url(response.signature) } : {}),
      ...(typeof response.getTransports === 'function'
        ? { transports: response.getTransports() }
        : {})
    }
  };
}

/** Runs the registration ceremony and returns the payload the server verifies. */
export async function createPasskey(options) {
  const publicKey = {
    challenge: fromBase64Url(options.challenge),
    rp: options.rp,
    user: {
      id: fromBase64Url(options.user.id),
      name: options.user.name,
      displayName: options.user.displayName
    },
    pubKeyCredParams: options.pubKeyCredParams,
    timeout: options.timeout || 60000,
    attestation: options.attestation || 'none',
    authenticatorSelection: options.authenticatorSelection,
    excludeCredentials: (options.excludeCredentials || []).map((entry) => ({
      ...entry,
      id: fromBase64Url(entry.id)
    }))
  };
  const credential = await navigator.credentials.create({ publicKey });
  if (!credential) throw new Error('Passkey creation was cancelled.');
  return serializeCredential(credential);
}

/** Runs the sign-in ceremony and returns the payload the server verifies. */
export async function getPasskey(options) {
  const publicKey = {
    challenge: fromBase64Url(options.challenge),
    rpId: options.rpId,
    timeout: options.timeout || 60000,
    userVerification: options.userVerification || 'preferred',
    ...(options.allowCredentials?.length
      ? {
        allowCredentials: options.allowCredentials.map((entry) => ({
          ...entry,
          id: fromBase64Url(entry.id)
        }))
      }
      : {})
  };
  const credential = await navigator.credentials.get({ publicKey });
  if (!credential) throw new Error('Passkey sign-in was cancelled.');
  return serializeCredential(credential);
}

/**
 * Passkey errors are DOMExceptions with a `name`; map them to plain language so
 * the UI never shows "NotAllowedError" to a member.
 */
export function describePasskeyError(err) {
  const name = String(err?.name || '');
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return 'Passkey prompt was cancelled or timed out. Please try again.';
  }
  if (name === 'SecurityError') {
    return 'Passkeys need a secure (HTTPS) origin that matches this site.';
  }
  if (name === 'InvalidStateError') {
    return 'This device already has a passkey for your account.';
  }
  if (name === 'NotSupportedError') {
    return 'This browser or device does not support passkeys.';
  }
  return err?.message || 'Passkey request failed.';
}
