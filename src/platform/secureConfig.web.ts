const AI_KEY_WEB_STORAGE = 'ji_ai_api_key_web';

/**
 * Web 端密钥存储（.web.ts 平台隔离，避免将 expo-secure-store 打包进 Web）
 */
export async function loadSecret(key: string): Promise<string> {
  if (typeof globalThis.localStorage === 'undefined') return '';
  try {
    return globalThis.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

export async function saveSecret(key: string, value: string): Promise<void> {
  if (typeof globalThis.localStorage === 'undefined') return;
  try {
    const trimmed = value.trim();
    if (!trimmed) {
      globalThis.localStorage.removeItem(key);
    } else {
      globalThis.localStorage.setItem(key, trimmed);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSecretApiKey(): Promise<string> {
  return loadSecret(AI_KEY_WEB_STORAGE);
}

export function saveSecretApiKey(apiKey: string): Promise<void> {
  return saveSecret(AI_KEY_WEB_STORAGE, apiKey);
}
