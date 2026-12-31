import type { ThemePreset } from './themePresets';

export function isValidHexColor(color: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(color);
}

export function getLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getContrastRatio(hex1: string, hex2: string): number {
  const l1 = getLuminance(hex1);
  const l2 = getLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const ACCESSIBLE_LIGHT_ON_ACCENT = '#fbf8f3';
const ACCESSIBLE_DARK_ON_ACCENT = '#20242b';
const WCAG_AA_NORMAL_TEXT_RATIO = 4.5;

export function resolveAccessibleAccentForeground(
  accentHex: string,
  preferredForeground?: string,
): string | null {
  const trimmed = accentHex.trim();
  if (!isValidHexColor(trimmed)) return null;

  if (preferredForeground) {
    const normalizedPreferred = preferredForeground.trim();
    if (
      isValidHexColor(normalizedPreferred) &&
      getContrastRatio(trimmed, normalizedPreferred) >= WCAG_AA_NORMAL_TEXT_RATIO
    ) {
      return normalizedPreferred;
    }
  }

  const lightRatio = getContrastRatio(trimmed, ACCESSIBLE_LIGHT_ON_ACCENT);
  const darkRatio = getContrastRatio(trimmed, ACCESSIBLE_DARK_ON_ACCENT);

  if (lightRatio >= darkRatio && lightRatio >= WCAG_AA_NORMAL_TEXT_RATIO) {
    return ACCESSIBLE_LIGHT_ON_ACCENT;
  }
  if (darkRatio >= WCAG_AA_NORMAL_TEXT_RATIO) {
    return ACCESSIBLE_DARK_ON_ACCENT;
  }
  return null;
}

export function validateCustomAccent(accent: string | null, targetLabelHex?: string): string | null {
  if (!accent) return null;
  const trimmed = accent.trim();
  if (!isValidHexColor(trimmed)) return null;

  if (targetLabelHex !== undefined) {
    const normalizedTarget = targetLabelHex.trim();
    if (!isValidHexColor(normalizedTarget)) return null;
    if (getContrastRatio(trimmed, normalizedTarget) < WCAG_AA_NORMAL_TEXT_RATIO) return null;
    return trimmed;
  }

  // When no fixed target foreground is specified, require WCAG AA >= 4.5:1
  // against the optimal rendered foreground (light or dark).
  return resolveAccessibleAccentForeground(trimmed) ? trimmed : null;
}

const NIGHT_SURFACES = {
  bg: '#12171a',
  surface: '#1b2227',
  surfaceRaised: '#243038',
  surfaceMuted: '#243038',
  surfaceSelected: '#243038',
  surfaceHover: '#1b2227',
  text: '#f2ede4',
  textSecondary: '#b5bbc4',
  textMuted: '#b5bbc4',
  border: '#3c4a54',
  borderStrong: '#6f7e8a',
  cardHover: '#243038',
};

const NIGHT_STATUS_TOKENS = {
  text: '#f2ede4',
  subtle: '#1b2227',
};

const NIGHT_CTA_SUBTLE = 'rgba(232, 137, 74, 0.16)';

const DAY_FALLBACK_SURFACES = {
  bg: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceRaised: '#F1F5F9',
  surfaceMuted: '#E2E8F0',
  surfaceSelected: '#EFF6FF',
  surfaceHover: '#F1F5F9',
  text: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#475569',
  border: '#E2E8F0',
  borderStrong: '#94A3B8',
  cardHover: '#F1F5F9',
};

const DARK_MODE_PRIMARY_OVERRIDES: Record<
  string,
  { primary: string; hover: string; pressed: string; text: string; light: string; glow: string }
> = {
  prodx_signature: {
    primary: '#38b889',
    hover: '#4ec89b',
    pressed: '#2da176',
    text: '#0f2a22',
    light: 'rgba(56, 184, 137, 0.16)',
    glow: 'rgba(56, 184, 137, 0.28)',
  },
  forest_luxury: {
    primary: '#38b889',
    hover: '#4ec89b',
    pressed: '#2da176',
    text: '#0f2a22',
    light: 'rgba(56, 184, 137, 0.16)',
    glow: 'rgba(56, 184, 137, 0.28)',
  },
  nordic_slate: {
    primary: '#60a5fa',
    hover: '#93c5fd',
    pressed: '#3b82f6',
    text: '#0f172a',
    light: 'rgba(96, 165, 250, 0.16)',
    glow: 'rgba(96, 165, 250, 0.28)',
  },
  royal_emerald: {
    primary: '#34d399',
    hover: '#6ee7b7',
    pressed: '#10b981',
    text: '#022c22',
    light: 'rgba(52, 211, 153, 0.16)',
    glow: 'rgba(52, 211, 153, 0.28)',
  },
  sunset_terracotta: {
    primary: '#fb923c',
    hover: '#fdba74',
    pressed: '#f97316',
    text: '#431407',
    light: 'rgba(251, 146, 60, 0.16)',
    glow: 'rgba(251, 146, 60, 0.28)',
  },
  rose_luxury: {
    primary: '#f472b6',
    hover: '#f9a8d4',
    pressed: '#ec4899',
    text: '#4c0519',
    light: 'rgba(244, 114, 182, 0.16)',
    glow: 'rgba(244, 114, 182, 0.28)',
  },
  classic_light: {
    primary: '#e4e4e7',
    hover: '#f4f4f5',
    pressed: '#d4d4d8',
    text: '#18181b',
    light: 'rgba(228, 228, 231, 0.16)',
    glow: 'rgba(228, 228, 231, 0.24)',
  },
  enterprise_obsidian: {
    primary: '#60a5fa',
    hover: '#93c5fd',
    pressed: '#3b82f6',
    text: '#0f172a',
    light: 'rgba(96, 165, 250, 0.16)',
    glow: 'rgba(96, 165, 250, 0.28)',
  },
  midnight_indigo: {
    primary: '#818cf8',
    hover: '#a5b4fc',
    pressed: '#6366f1',
    text: '#0f172a',
    light: 'rgba(129, 140, 248, 0.16)',
    glow: 'rgba(129, 140, 248, 0.28)',
  },
};

const LIGHT_MODE_DARK_PRESET_SURFACES: Record<string, typeof DAY_FALLBACK_SURFACES> = {
  titanium_emerald: {
    bg: '#f4f5f6',
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    surfaceMuted: '#e8ebee',
    surfaceSelected: '#e3f5ed',
    surfaceHover: '#e8ebee',
    text: '#111315',
    textSecondary: '#3b414d',
    textMuted: '#525866',
    border: '#dce0e5',
    borderStrong: '#6b7280',
    cardHover: '#e8ebee',
  },
};

const LIGHT_MODE_DARK_PRESET_PRIMARY_OVERRIDES: Record<
  string,
  { primary: string; hover: string; pressed: string; text: string; light: string; glow: string }
> = {
  cyberpunk_neon: {
    primary: '#0e7490',
    hover: '#155e75',
    pressed: '#164e63',
    text: '#ffffff',
    light: 'rgba(14, 116, 144, 0.10)',
    glow: 'rgba(14, 116, 144, 0.22)',
  },
  titanium_emerald: {
    primary: '#046c4e',
    hover: '#03543f',
    pressed: '#064e3b',
    text: '#ffffff',
    light: 'rgba(4, 108, 78, 0.10)',
    glow: 'rgba(4, 108, 78, 0.22)',
  },
};

export function buildThemeVariables(
  preset: ThemePreset,
  mode: 'light' | 'dark',
  customAccent: string | null,
): Record<string, string> {
  const isDarkMode = mode === 'dark';
  const validatedAccent = validateCustomAccent(customAccent);
  const resolvedCustomForeground = validatedAccent
    ? resolveAccessibleAccentForeground(validatedAccent, preset.semanticTokens.primaryText)
    : null;
  const customAccentPair =
    validatedAccent && resolvedCustomForeground
      ? { primary: validatedAccent, text: resolvedCustomForeground }
      : null;

  // Brand primary tokens stay faithful to the preset/custom accent (used on executive brand headers & preset previews).
  const brandPrimary = customAccentPair ? customAccentPair.primary : preset.primary;
  const brandPrimaryText = customAccentPair
    ? customAccentPair.text
    : preset.semanticTokens.primaryText;
  const brandPrimaryHover = customAccentPair
    ? customAccentPair.primary
    : preset.semanticTokens.primaryHover;
  const brandPrimaryPressed = customAccentPair
    ? customAccentPair.primary
    : preset.semanticTokens.primaryPressed;

  // Interactive UI primary tokens (--primary-color / --primary-text) adapt preset primaries in dark & light modes
  // so text-primary on cards and bg-primary + text-primary-foreground satisfy WCAG AA >= 4.5:1 across all 10 presets.
  const darkPrimaryOverride =
    isDarkMode && !customAccentPair
      ? (DARK_MODE_PRIMARY_OVERRIDES[preset.id] ?? (!preset.isDark ? DARK_MODE_PRIMARY_OVERRIDES.prodx_signature : null))
      : null;
  const lightPrimaryOverride =
    !isDarkMode && !customAccentPair && preset.isDark
      ? (LIGHT_MODE_DARK_PRESET_PRIMARY_OVERRIDES[preset.id] ?? null)
      : null;
  const adaptivePrimaryOverride = darkPrimaryOverride ?? lightPrimaryOverride;

  const activePrimary = adaptivePrimaryOverride ? adaptivePrimaryOverride.primary : brandPrimary;
  const activePrimaryText = adaptivePrimaryOverride ? adaptivePrimaryOverride.text : brandPrimaryText;
  const activePrimaryHover = adaptivePrimaryOverride ? adaptivePrimaryOverride.hover : brandPrimaryHover;

  let bgColor = preset.background;
  let cardColor = preset.card;
  let cardHoverColor = preset.cardHover;
  let textColor = preset.text;
  let textMutedColor = preset.textMuted;
  let borderColor = preset.border;
  let borderHoverColor = preset.borderHover;
  const primaryDarkColor = activePrimaryHover;
  const primaryLightColor = adaptivePrimaryOverride ? adaptivePrimaryOverride.light : preset.primaryLight;
  const primaryGlow = adaptivePrimaryOverride ? adaptivePrimaryOverride.glow : preset.primaryGlow;

  let brandBg = preset.semanticTokens.bg;
  let brandSurface = preset.semanticTokens.surface;
  let brandSurfaceRaised = preset.semanticTokens.surfaceRaised;
  let brandSurfaceMuted = preset.semanticTokens.surfaceMuted;
  let brandSurfaceSelected = preset.semanticTokens.surfaceSelected;
  let brandSurfaceHover = preset.semanticTokens.surfaceHover;
  let brandText = preset.semanticTokens.text;
  let brandTextSecondary = preset.semanticTokens.textSecondary;
  let brandTextMuted = preset.semanticTokens.textMuted;
  let brandBorder = preset.semanticTokens.border;
  let brandBorderStrong = preset.semanticTokens.borderStrong;

  if (isDarkMode) {
    if (preset.isDark) {
      bgColor = preset.background;
      cardColor = preset.card;
      cardHoverColor = preset.cardHover;
      textColor = preset.text;
      textMutedColor = preset.textMuted;
      borderColor = preset.border;
      borderHoverColor = preset.borderHover;
      brandBg = preset.semanticTokens.bg;
      brandSurface = preset.semanticTokens.surface;
      brandSurfaceRaised = preset.semanticTokens.surfaceRaised;
      brandSurfaceMuted = preset.semanticTokens.surfaceMuted;
      brandSurfaceSelected = preset.semanticTokens.surfaceSelected;
      brandSurfaceHover = preset.semanticTokens.surfaceHover;
      brandText = preset.semanticTokens.text;
      brandTextSecondary = preset.semanticTokens.textSecondary;
      brandTextMuted = preset.semanticTokens.textMuted;
      brandBorder = preset.semanticTokens.border;
      brandBorderStrong = preset.semanticTokens.borderStrong;
    } else {
      bgColor = NIGHT_SURFACES.bg;
      cardColor = NIGHT_SURFACES.surface;
      cardHoverColor = NIGHT_SURFACES.cardHover;
      textColor = NIGHT_SURFACES.text;
      textMutedColor = NIGHT_SURFACES.textMuted;
      borderColor = NIGHT_SURFACES.border;
      borderHoverColor = NIGHT_SURFACES.borderStrong;
      brandBg = NIGHT_SURFACES.bg;
      brandSurface = NIGHT_SURFACES.surface;
      brandSurfaceRaised = NIGHT_SURFACES.surfaceRaised;
      brandSurfaceMuted = NIGHT_SURFACES.surfaceMuted;
      brandSurfaceSelected = NIGHT_SURFACES.surfaceSelected;
      brandSurfaceHover = NIGHT_SURFACES.surfaceHover;
      brandText = NIGHT_SURFACES.text;
      brandTextSecondary = NIGHT_SURFACES.textSecondary;
      brandTextMuted = NIGHT_SURFACES.textMuted;
      brandBorder = NIGHT_SURFACES.border;
      brandBorderStrong = NIGHT_SURFACES.borderStrong;
    }
  } else {
    if (!preset.isDark) {
      bgColor = preset.background;
      cardColor = preset.card;
      cardHoverColor = preset.cardHover;
      textColor = preset.text;
      textMutedColor = preset.textMuted;
      borderColor = preset.border;
      borderHoverColor = preset.borderHover;
      brandBg = preset.semanticTokens.bg;
      brandSurface = preset.semanticTokens.surface;
      brandSurfaceRaised = preset.semanticTokens.surfaceRaised;
      brandSurfaceMuted = preset.semanticTokens.surfaceMuted;
      brandSurfaceSelected = preset.semanticTokens.surfaceSelected;
      brandSurfaceHover = preset.semanticTokens.surfaceHover;
      brandText = preset.semanticTokens.text;
      brandTextSecondary = preset.semanticTokens.textSecondary;
      brandTextMuted = preset.semanticTokens.textMuted;
      brandBorder = preset.semanticTokens.border;
      brandBorderStrong = preset.semanticTokens.borderStrong;
    } else {
      const daySurfaces = LIGHT_MODE_DARK_PRESET_SURFACES[preset.id] ?? DAY_FALLBACK_SURFACES;
      bgColor = daySurfaces.bg;
      cardColor = daySurfaces.surface;
      cardHoverColor = daySurfaces.cardHover;
      textColor = daySurfaces.text;
      textMutedColor = daySurfaces.textMuted;
      borderColor = daySurfaces.border;
      borderHoverColor = daySurfaces.borderStrong;
      brandBg = daySurfaces.bg;
      brandSurface = daySurfaces.surface;
      brandSurfaceRaised = daySurfaces.surfaceRaised;
      brandSurfaceMuted = daySurfaces.surfaceMuted;
      brandSurfaceSelected = daySurfaces.surfaceSelected;
      brandSurfaceHover = daySurfaces.surfaceHover;
      brandText = daySurfaces.text;
      brandTextSecondary = daySurfaces.textSecondary;
      brandTextMuted = daySurfaces.textMuted;
      brandBorder = daySurfaces.border;
      brandBorderStrong = daySurfaces.borderStrong;
    }
  }

  const focusRing = isDarkMode
    ? (preset.id === 'titanium_emerald' ? '#34d399' : '#ff782e')
    : (preset.id === 'titanium_emerald'
        ? '#046c4e'
        : (preset.id === 'prodx_signature' || preset.id === 'forest_luxury' ? '#0f2a22' : '#ea580c'));

  return {
    '--primary-color': activePrimary,
    '--primary-dark': primaryDarkColor,
    '--primary-light': primaryLightColor,
    '--primary-glow': primaryGlow,
    '--primary-text': activePrimaryText,
    '--bg-color': bgColor,
    '--card-color': cardColor,
    '--card-hover': cardHoverColor,
    '--text-color': textColor,
    '--text-muted': textMutedColor,
    '--border-color': borderColor,
    '--border-hover': borderHoverColor,
    '--button-radius': preset.buttonRadius,
    '--card-radius': preset.cardRadius,
    '--focus-ring': focusRing,
    '--focus-ring-offset': '2px',

    // Semantic roles
    '--brand-bg': brandBg,
    '--brand-surface': brandSurface,
    '--brand-surface-raised': brandSurfaceRaised,
    '--brand-surface-muted': brandSurfaceMuted,
    '--brand-surface-selected': brandSurfaceSelected,
    '--brand-surface-hover': brandSurfaceHover,
    '--brand-text': brandText,
    '--brand-text-secondary': brandTextSecondary,
    '--brand-text-muted': brandTextMuted,
    '--brand-border': brandBorder,
    '--brand-border-strong': brandBorderStrong,
    '--brand-primary': brandPrimary,
    '--brand-primary-hover': brandPrimaryHover,
    '--brand-primary-pressed': brandPrimaryPressed,
    '--brand-primary-text': brandPrimaryText,

    // Status and CTA tokens (preserved across all presets; dark mode uses readable night status text/subtle)
    '--brand-cta': preset.semanticTokens.cta,
    '--brand-cta-hover': preset.semanticTokens.ctaHover,
    '--brand-cta-pressed': preset.semanticTokens.ctaPressed,
    '--brand-cta-text': preset.semanticTokens.ctaText,
    '--brand-cta-subtle': isDarkMode ? NIGHT_CTA_SUBTLE : preset.semanticTokens.ctaSubtle,
    '--brand-success': preset.semanticTokens.success,
    '--brand-success-text': isDarkMode ? NIGHT_STATUS_TOKENS.text : preset.semanticTokens.successText,
    '--brand-success-subtle': isDarkMode ? NIGHT_STATUS_TOKENS.subtle : preset.semanticTokens.successSubtle,
    '--brand-warning': preset.semanticTokens.warning,
    '--brand-warning-text': isDarkMode ? NIGHT_STATUS_TOKENS.text : preset.semanticTokens.warningText,
    '--brand-warning-subtle': isDarkMode ? NIGHT_STATUS_TOKENS.subtle : preset.semanticTokens.warningSubtle,
    '--brand-danger': preset.semanticTokens.danger,
    '--brand-danger-text': isDarkMode ? NIGHT_STATUS_TOKENS.text : preset.semanticTokens.dangerText,
    '--brand-danger-subtle': isDarkMode ? NIGHT_STATUS_TOKENS.subtle : preset.semanticTokens.dangerSubtle,
    '--brand-info': preset.semanticTokens.info,
    '--brand-info-text': isDarkMode ? NIGHT_STATUS_TOKENS.text : preset.semanticTokens.infoText,
    '--brand-info-subtle': isDarkMode ? NIGHT_STATUS_TOKENS.subtle : preset.semanticTokens.infoSubtle,
  };
}
