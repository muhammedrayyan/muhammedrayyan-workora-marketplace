import * as SecureStore from "expo-secure-store";

// Supabase keeps the session (access + refresh token) in this storage. iOS
// Keychain / Android Keystore entries are limited to ~2 KB, and a session is
// larger, so values are split into chunks:
//   <key>.n      -> number of chunks
//   <key>.0..n-1 -> the chunks
// Keys may only contain letters, digits, ".", "-" and "_".

export const CHUNK_SIZE = 1800;

export type KeyValueBackend = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export type AsyncStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export function safeStorageKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, "_");
}

export function createChunkedStorage(backend: KeyValueBackend, chunkSize = CHUNK_SIZE): AsyncStorageLike {
  const countKey = (key: string) => `${safeStorageKey(key)}.n`;
  const chunkKey = (key: string, index: number) => `${safeStorageKey(key)}.${index}`;

  async function readCount(key: string): Promise<number> {
    const raw = await backend.getItemAsync(countKey(key));
    const count = Number(raw);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  async function removeChunks(key: string, from: number, to: number) {
    for (let index = from; index < to; index += 1) {
      await backend.deleteItemAsync(chunkKey(key, index));
    }
  }

  return {
    async getItem(key) {
      const count = await readCount(key);
      if (!count) return null;
      const parts: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const part = await backend.getItemAsync(chunkKey(key, index));
        // A missing chunk means a half-written value: treat it as signed out.
        if (part == null) return null;
        parts.push(part);
      }
      return parts.join("");
    },
    async setItem(key, value) {
      const previous = await readCount(key);
      const chunks: string[] = [];
      for (let offset = 0; offset < value.length; offset += chunkSize) {
        chunks.push(value.slice(offset, offset + chunkSize));
      }
      if (!chunks.length) chunks.push("");
      for (let index = 0; index < chunks.length; index += 1) {
        await backend.setItemAsync(chunkKey(key, index), chunks[index] ?? "");
      }
      await backend.setItemAsync(countKey(key), String(chunks.length));
      if (previous > chunks.length) await removeChunks(key, chunks.length, previous);
    },
    async removeItem(key) {
      const count = await readCount(key);
      await backend.deleteItemAsync(countKey(key));
      await removeChunks(key, 0, count);
    },
  };
}

const secureBackend: KeyValueBackend = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) =>
    SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
};

/** Session storage for Supabase Auth, backed by the device keychain/keystore. */
export const secureSessionStorage = createChunkedStorage(secureBackend);

/** Small non-secret device values (for example the OTP cooldown state). */
export const deviceStore = {
  get: (key: string) => SecureStore.getItemAsync(safeStorageKey(key)),
  set: (key: string, value: string) => SecureStore.setItemAsync(safeStorageKey(key), value),
  remove: (key: string) => SecureStore.deleteItemAsync(safeStorageKey(key)),
};
