import test from 'node:test';
import assert from 'node:assert/strict';
import ConfigPersistenceManager, { THEME_DEFAULT_EPOCH } from './configPersistenceManager';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    get length(): number {
      return store.size;
    },
  };
}

test('fresh storage defaults to titanium_emerald with system mode and current epoch', () => {
  const prev = globalThis.localStorage;
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });

    const cfg = ConfigPersistenceManager.getConfig();
    assert.equal(cfg.theme.presetId, 'titanium_emerald');
    assert.equal(cfg.theme.mode, 'system');
    assert.equal(cfg.theme.defaultEpoch, THEME_DEFAULT_EPOCH);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: prev,
      configurable: true,
      writable: true,
    });
  }
});

test('pre-migration persisted config and legacy theme keys are reset once to titanium_emerald while preserving payments and hardware', () => {
  const prev = globalThis.localStorage;
  const storage = createMemoryStorage({
    prodx_pos_theme_preset: 'prodx_signature',
    prodx_pos_theme_mode: 'light',
    prodx_custom_accent_color: '#123456',
    prodx_enterprise_config_v1: JSON.stringify({
      branding: { customLogo: 'https://cdn.example/logo.svg', customAccentColor: '#123456' },
      theme: { mode: 'light', presetId: 'prodx_signature' },
      hardware: { keyboardFocusCapture: false },
      payments: { promptPayId: '0899999999', terminalId: 'TRM-99' },
    }),
  });

  try {
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });

    const migrated = ConfigPersistenceManager.getConfig();
    assert.equal(migrated.theme.presetId, 'titanium_emerald');
    assert.equal(migrated.theme.mode, 'system');
    assert.equal(migrated.theme.defaultEpoch, THEME_DEFAULT_EPOCH);
    assert.equal(migrated.branding.customAccentColor, null);
    assert.equal(migrated.branding.customLogo, 'https://cdn.example/logo.svg');
    assert.equal(migrated.hardware.keyboardFocusCapture, false);
    assert.equal(migrated.payments.promptPayId, '0899999999');
    assert.equal(migrated.payments.terminalId, 'TRM-99');

    // Legacy scattered theme keys must be cleared
    assert.equal(storage.getItem('prodx_pos_theme_preset'), null);
    assert.equal(storage.getItem('prodx_pos_theme_mode'), null);
    assert.equal(storage.getItem('prodx_custom_accent_color'), null);

    // Subsequent explicit user selection MUST be preserved (idempotent one-time reset)
    ConfigPersistenceManager.updateConfig({
      theme: { presetId: 'forest_luxury', mode: 'light' },
    });
    const afterUserChoice = ConfigPersistenceManager.getConfig();
    assert.equal(afterUserChoice.theme.presetId, 'forest_luxury');
    assert.equal(afterUserChoice.theme.mode, 'light');
    assert.equal(afterUserChoice.theme.defaultEpoch, THEME_DEFAULT_EPOCH);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      value: prev,
      configurable: true,
      writable: true,
    });
  }
});
