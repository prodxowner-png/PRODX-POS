export const THEME_DEFAULT_EPOCH = 'titanium_emerald_v1';

export interface AppConfiguration {
  branding: {
    customLogo: string | null;
    customAccentColor: string | null;
  };
  theme: {
    mode: 'light' | 'dark' | 'system';
    presetId: string;
    defaultEpoch?: string;
  };
  hardware: {
    keyboardFocusCapture: boolean;
  };
  payments: {
    promptPayId: string;
    terminalId: string;
  };
}

const DEFAULT_CONFIG: AppConfiguration = {
  branding: {
    customLogo: null,
    customAccentColor: null,
  },
  theme: {
    mode: 'system',
    presetId: 'titanium_emerald',
    defaultEpoch: THEME_DEFAULT_EPOCH,
  },
  hardware: {
    keyboardFocusCapture: true,
  },
  payments: {
    promptPayId: '0812345678', // Default simulation ID
    terminalId: 'TRM-VERIFONE-01',
  }
};

class ConfigPersistenceManager {
  private static STORAGE_KEY = 'prodx_enterprise_config_v1';

  /**
   * Clears old scattered configuration keys from previous versions
   * to ensure a clean slate as requested by the user.
   */
  static clearLegacyConfigs() {
    if (typeof localStorage === 'undefined') return;
    const legacyKeys = [
      'prodx_custom_logo',
      'prodx_pos_theme_preset',
      'prodx_custom_accent_color',
      'prodx_pos_theme_mode',
      'prodx_pos_theme'
    ];
    legacyKeys.forEach(key => localStorage.removeItem(key));
  }

  private static clearLegacyThemeKeys() {
    if (typeof localStorage === 'undefined') return;
    const legacyThemeKeys = [
      'prodx_pos_theme_preset',
      'prodx_custom_accent_color',
      'prodx_pos_theme_mode',
      'prodx_pos_theme',
    ];
    legacyThemeKeys.forEach(key => localStorage.removeItem(key));
  }

  /**
   * Retrieves the current unified configuration.
   * Performs a one-time idempotent reset to PRODX Titanium Emerald when
   * encountering pre-migration storage without THEME_DEFAULT_EPOCH.
   */
  static getConfig(): AppConfiguration {
    if (typeof localStorage === 'undefined') {
      return DEFAULT_CONFIG;
    }
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.theme?.defaultEpoch !== THEME_DEFAULT_EPOCH) {
          const migrated: AppConfiguration = {
            branding: {
              ...DEFAULT_CONFIG.branding,
              ...(parsed.branding || {}),
              customAccentColor: null,
            },
            theme: { ...DEFAULT_CONFIG.theme },
            hardware: { ...DEFAULT_CONFIG.hardware, ...parsed.hardware },
            payments: { ...DEFAULT_CONFIG.payments, ...parsed.payments },
          };
          this.clearLegacyThemeKeys();
          localStorage.setItem(this.STORAGE_KEY, JSON.stringify(migrated));
          return migrated;
        }
        return {
          branding: { ...DEFAULT_CONFIG.branding, ...parsed.branding },
          theme: { ...DEFAULT_CONFIG.theme, ...parsed.theme },
          hardware: { ...DEFAULT_CONFIG.hardware, ...parsed.hardware },
          payments: { ...DEFAULT_CONFIG.payments, ...parsed.payments },
        };
      }
      // Fresh storage or legacy scattered keys only: clear stale theme keys once
      if (
        localStorage.getItem('prodx_pos_theme_preset') !== null ||
        localStorage.getItem('prodx_pos_theme_mode') !== null ||
        localStorage.getItem('prodx_custom_accent_color') !== null ||
        localStorage.getItem('prodx_pos_theme') !== null
      ) {
        this.clearLegacyThemeKeys();
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(DEFAULT_CONFIG));
      }
    } catch (e) {
      console.warn('Failed to parse config from localStorage', e);
    }
    return DEFAULT_CONFIG;
  }

  /**
   * Saves partial updates to the unified configuration.
   */
  static updateConfig(updates: {
    branding?: Partial<AppConfiguration['branding']>;
    theme?: Partial<AppConfiguration['theme']>;
    hardware?: Partial<AppConfiguration['hardware']>;
    payments?: Partial<AppConfiguration['payments']>;
  }) {
    const current = this.getConfig();
    const nextConfig: AppConfiguration = {
      branding: { ...current.branding, ...updates.branding },
      theme: { ...current.theme, ...updates.theme, defaultEpoch: THEME_DEFAULT_EPOCH },
      hardware: { ...current.hardware, ...updates.hardware },
      payments: { ...current.payments, ...updates.payments },
    };
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(nextConfig));
    }
    return nextConfig;
  }

  /**
   * Clears all configurations and restores defaults.
   */
  static resetToDefaults() {
    localStorage.removeItem(this.STORAGE_KEY);
    this.clearLegacyConfigs();
  }
}

export default ConfigPersistenceManager;
