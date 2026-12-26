import type { SyncEnvelope } from '@/db/types';
import { parseAndValidateSyncEnvelope } from '@/domain/portability/portabilityService';

export const E2EE_FORMAT_TAG = 'ji-e2ee-v1';
const PBKDF2_ITERATIONS = 120_000;

export interface EncryptedSyncPackage {
  format: typeof E2EE_FORMAT_TAG;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

export class SyncCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncCryptoError';
  }
}

export function isE2eeSupported(): boolean {
  return (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  );
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_DECODE = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_CHARS.length; i++) {
    table[B64_CHARS.charCodeAt(i)] = i;
  }
  return table;
})();

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  let buf = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    buf +=
      B64_CHARS[(triple >>> 18) & 0x3f] +
      B64_CHARS[(triple >>> 12) & 0x3f] +
      (i + 1 < bytes.length ? B64_CHARS[(triple >>> 6) & 0x3f] : '=') +
      (i + 2 < bytes.length ? B64_CHARS[triple & 0x3f] : '=');
    if (buf.length >= 32768) {
      chunks.push(buf);
      buf = '';
    }
  }
  if (buf.length > 0) chunks.push(buf);
  return chunks.join('');
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/[\r\n\s]/g, '');
  if (clean.length % 4 !== 0) {
    throw new SyncCryptoError('加密数据格式无效');
  }
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLength = (clean.length / 4) * 3 - padding;
  const out = new Uint8Array(new ArrayBuffer(byteLength));

  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    const v0 = c0 < 128 ? B64_DECODE[c0] : -1;
    const v1 = c1 < 128 ? B64_DECODE[c1] : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? B64_DECODE[c2] : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? B64_DECODE[c3] : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new SyncCryptoError('加密数据包含非法字符');
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < byteLength) out[outIdx++] = (triple >>> 16) & 0xff;
    if (outIdx < byteLength) out[outIdx++] = (triple >>> 8) & 0xff;
    if (outIdx < byteLength) out[outIdx++] = triple & 0xff;
  }
  return out;
}

export function utf8ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const buf = new ArrayBuffer(encoded.byteLength);
  const view = new Uint8Array(buf);
  view.set(encoded);
  return view;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    utf8ToBytes(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encodeSyncPayload(
  envelope: SyncEnvelope,
  passphrase?: string | null
): Promise<string> {
  const plainJson = JSON.stringify(envelope);
  const secret = passphrase?.trim() ?? '';
  if (!secret) {
    return plainJson;
  }

  if (!isE2eeSupported()) {
    throw new SyncCryptoError('当前环境暂不支持端到端加密，可先留空口令使用 HTTPS 同步');
  }

  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(secret, salt, PBKDF2_ITERATIONS);
  const encryptedBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    utf8ToBytes(plainJson)
  );

  const pkg: EncryptedSyncPackage = {
    format: E2EE_FORMAT_TAG,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
  return JSON.stringify(pkg);
}

export async function decodeSyncPayload(
  rawText: string,
  passphrase?: string | null
): Promise<SyncEnvelope> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new SyncCryptoError('远端同步文件不是有效的 JSON');
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    (parsed as Partial<EncryptedSyncPackage>).format === E2EE_FORMAT_TAG
  ) {
    const pkg = parsed as EncryptedSyncPackage;
    const secret = passphrase?.trim() ?? '';
    if (!secret) {
      throw new SyncCryptoError('远端数据已加密，请先填写同步口令');
    }
    if (!isE2eeSupported()) {
      throw new SyncCryptoError('当前环境暂不支持解密端到端加密备份');
    }

    try {
      const salt = base64ToBytes(pkg.saltB64);
      const iv = base64ToBytes(pkg.ivB64);
      const ciphertext = base64ToBytes(pkg.ciphertextB64);
      const key = await deriveAesKey(secret, salt, pkg.iterations || PBKDF2_ITERATIONS);
      const plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        ciphertext
      );
      const plainText = new TextDecoder().decode(plainBuf);
      return parseAndValidateSyncEnvelope(plainText);
    } catch (err) {
      if (err instanceof SyncCryptoError) throw err;
      throw new SyncCryptoError('同步口令错误或远端数据已损坏');
    }
  }

  return parseAndValidateSyncEnvelope(rawText);
}
