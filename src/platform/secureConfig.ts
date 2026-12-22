const AI_KEY_STORAGE_NAME = 'ji_ai_api_key';

/**
 * 移动端安全密钥存储（iOS Keychain / Android Keystore，封装 expo-secure-store）
 */
export async function loadSecret(key: string): Promise<string> {
  try {
    const SecureStore = await import('expo-secure-store');
    return (await SecureStore.getItemAsync(key)) ?? '';
  } catch {
    return '';
  }
}

export async function saveSecret(key: string, value: string): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store');
    const trimmed = value.trim();
    if (!trimmed) {
      await SecureStore.deleteItemAsync(key);
    } else {
      await SecureStore.setItemAsync(key, trimmed);
    }
  } catch {
    // Ignore on unsupported environment
  }
}

export function loadSecretApiKey(): Promise<string> {
  return loadSecret(AI_KEY_STORAGE_NAME);
}

export function saveSecretApiKey(apiKey: string): Promise<void> {
  return saveSecret(AI_KEY_STORAGE_NAME, apiKey);
}
