const AI_KEY_STORAGE_NAME = 'ji_ai_api_key';

/**
 * 移动端安全密钥存储（iOS Keychain / Android Keystore，封装 expo-secure-store）
 */
export async function loadSecretApiKey(): Promise<string> {
  try {
    const SecureStore = await import('expo-secure-store');
    return (await SecureStore.getItemAsync(AI_KEY_STORAGE_NAME)) ?? '';
  } catch {
    return '';
  }
}

export async function saveSecretApiKey(apiKey: string): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store');
    const trimmed = apiKey.trim();
    if (!trimmed) {
      await SecureStore.deleteItemAsync(AI_KEY_STORAGE_NAME);
    } else {
      await SecureStore.setItemAsync(AI_KEY_STORAGE_NAME, trimmed);
    }
  } catch {
    // Ignore on unsupported environment
  }
}
