import { createClient } from '@supabase/supabase-js';
import { isValidOwnerSupabaseConfig } from './authFlow.ts';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const supabasePublishableKey = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
)?.trim();

export const supabaseConfigReady = isValidOwnerSupabaseConfig(
  supabaseUrl,
  supabasePublishableKey,
);

function createOwnerSessionStorage(): Storage {
  const memoryFallback = new Map<string, string>();
  const getSessionStore = (): Storage | null => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        return window.sessionStorage;
      }
    } catch {
      // Fall back to in-memory storage when sessionStorage is blocked
    }
    return null;
  };

  return {
    get length() {
      const store = getSessionStore();
      return store ? store.length : memoryFallback.size;
    },
    clear() {
      const store = getSessionStore();
      if (store) store.clear();
      else memoryFallback.clear();
    },
    getItem(key: string) {
      const store = getSessionStore();
      if (store) return store.getItem(key);
      return memoryFallback.get(key) ?? null;
    },
    key(index: number) {
      const store = getSessionStore();
      if (store) return store.key(index);
      return Array.from(memoryFallback.keys())[index] ?? null;
    },
    removeItem(key: string) {
      const store = getSessionStore();
      if (store) store.removeItem(key);
      else memoryFallback.delete(key);
    },
    setItem(key: string, value: string) {
      const store = getSessionStore();
      if (store) store.setItem(key, value);
      else memoryFallback.set(key, value);
    },
  };
}

export const supabase = supabaseConfigReady
  ? createClient(supabaseUrl!, supabasePublishableKey!, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        // Scope high-privilege Owner Console tokens to the browser tab session
        // rather than persisting across browser restarts in localStorage.
        storage: createOwnerSessionStorage(),
        // No OAuth, magic-link or password-recovery flow exists in this console, so the
        // client must never adopt a session from the URL (session fixation). Re-enable
        // only together with a reviewed redirect flow.
        detectSessionInUrl: false,
        storageKey: 'prodx-owner-console-auth',
      },
    })
  : null;
