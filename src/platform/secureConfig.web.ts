const AI_KEY_WEB_STORAGE = 'ji_ai_api_key_web';

/**
 * Web 端密钥存储（.web.ts 平台隔离，避免将 expo-secure-store 打包进 Web）
 */
export async function loadSecretApiKey(): Promise<string> {
  if (typeof globalThis.localStorage === 'undefined') return '';
  try {
    return globalThis.localStorage.getItem(AI_KEY_WEB_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export async function saveSecretApiKey(apiKey: string): Promise<void> {
  if (typeof globalThis.localStorage === 'undefined') return;
  try {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      globalThis.localStorage.removeItem(AI_KEY_WEB_STORAGE);
    } else {
      globalThis.localStorage.setItem(AI_KEY_WEB_STORAGE, trimmed);
    }
  } catch {
    // Ignore storage quota errors
  }
}
