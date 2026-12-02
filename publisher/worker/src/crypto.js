// Utilidades criptográficas basadas en Web Crypto API (compatible con Cloudflare Workers y Node 20+).

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function deriveAesKey(secret) {
  if (!secret || String(secret).length < 16) {
    throw new Error('TOKEN_ENCRYPTION_KEY debe tener al menos 16 caracteres.');
  }
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(secret)));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext, secret) {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(String(plaintext))
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv)
  };
}

export async function decryptSecret(ciphertext, ivBase64, secret) {
  const key = await deriveAesKey(secret);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivBase64) },
    key,
    base64ToBytes(ciphertext)
  );
  return decoder.decode(decrypted);
}

export async function signMediaKey(key, expiresAtUnix, secret) {
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    hmacKey,
    encoder.encode(`${key}:${expiresAtUnix}`)
  );
  return bytesToHex(new Uint8Array(signature));
}

export function timingSafeEqual(a, b) {
  const bytesA = encoder.encode(String(a || ''));
  const bytesB = encoder.encode(String(b || ''));
  if (bytesA.length !== bytesB.length || bytesA.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) diff |= bytesA[i] ^ bytesB[i];
  return diff === 0;
}

export async function verifyMediaSignature(key, expiresAtUnix, sig, secret, nowUnix = Math.floor(Date.now() / 1000)) {
  const exp = Number(expiresAtUnix);
  if (!Number.isFinite(exp) || exp < nowUnix) return false;
  const expected = await signMediaKey(key, exp, secret);
  return timingSafeEqual(expected, sig);
}
