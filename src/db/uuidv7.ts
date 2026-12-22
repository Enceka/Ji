/**
 * RFC 9562 UUIDv7 生成器（时间有序、单调递增、零外部依赖）
 * 用于所有持久化业务表主键，保证离线多端写入零冲突。
 */

let lastTimestamp = 0;
let lastSeq = 0;

function fillRandomBytes(bytes: Uint8Array<ArrayBuffer>): void {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
}

export function uuidv7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(new ArrayBuffer(16));
  fillRandomBytes(bytes);

  let ts = Math.floor(nowMs);
  if (ts <= lastTimestamp) {
    lastSeq = (lastSeq + 1) & 0x0fff;
    if (lastSeq === 0) {
      ts = lastTimestamp + 1;
    } else {
      ts = lastTimestamp;
    }
  } else {
    lastSeq = ((bytes[6] & 0x0f) << 8) | bytes[7];
  }
  lastTimestamp = ts;

  // 48-bit big-endian Unix timestamp in ms
  bytes[0] = Math.floor(ts / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(ts / 0x100000000) & 0xff;
  bytes[2] = (ts >>> 24) & 0xff;
  bytes[3] = (ts >>> 16) & 0xff;
  bytes[4] = (ts >>> 8) & 0xff;
  bytes[5] = ts & 0xff;

  // 4-bit version (7) + 12-bit monotonic sequence
  bytes[6] = 0x70 | ((lastSeq >>> 8) & 0x0f);
  bytes[7] = lastSeq & 0xff;

  // 2-bit variant (10xx)
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isUuidv7(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
