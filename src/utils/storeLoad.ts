import type { LazyStore } from "@tauri-apps/plugin-store";

/**
 * plugin-store の get をタイムアウト付きでリトライする。
 * アプリ起動直後は IPC が準備中で invoke が落ちることがあるため。
 */
export async function getWithRetry<T>(
  store: LazyStore,
  key: string,
  attempts = 5,
): Promise<T | null | undefined> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await Promise.race([
        store.get<T>(key),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 2000)),
      ]);
    } catch (e) {
      lastError = e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastError;
}
