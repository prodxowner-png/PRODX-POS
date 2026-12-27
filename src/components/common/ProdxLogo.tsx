import React from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';

export const DEFAULT_PRODX_LOGO_URL = '/prodx-pos-logo.svg';
export const DEFAULT_PRODX_RECEIPT_LOGO_URL = '/prodx-pos-receipt-logo.svg';

export type ProdxLogoVariant = 'full' | 'horizontal' | 'mark' | 'receipt';
export type ProdxLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface ProdxLogoProps {
  variant?: ProdxLogoVariant;
  size?: ProdxLogoSize;
  className?: string;
  showTagline?: boolean;
  monochrome?: boolean;
  customLogoUrl?: string | null;
}

const SIZE_MAP: Record<
  ProdxLogoSize,
  { mark: number; title: string; tagline: string; gap: string; radius: string }
> = {
  xs: { mark: 24, title: 'text-xs', tagline: 'text-[9px]', gap: 'gap-1.5', radius: 'rounded-lg' },
  sm: { mark: 32, title: 'text-sm', tagline: 'text-[10px]', gap: 'gap-2', radius: 'rounded-xl' },
  md: { mark: 40, title: 'text-base', tagline: 'text-[11px]', gap: 'gap-2.5', radius: 'rounded-xl' },
  lg: { mark: 52, title: 'text-lg', tagline: 'text-xs', gap: 'gap-3', radius: 'rounded-2xl' },
  xl: { mark: 68, title: 'text-2xl', tagline: 'text-xs', gap: 'gap-3.5', radius: 'rounded-2xl' },
};

/**
 * Official PRODX POS PX brand mark (used in app headers, LoginScreen, Admin Console, and sidebars)
 */
export const ProdxVectorMark: React.FC<{
  size?: number;
  monochrome?: boolean;
  className?: string;
}> = ({ size = 40, monochrome = false, className = '' }) => {
  return (
    <img
      src={DEFAULT_PRODX_LOGO_URL}
      alt="PRODX POS"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none object-contain ${monochrome ? 'grayscale contrast-200' : ''} ${className}`}
    />
  );
};

/**
 * High-contrast monochrome logo lockup optimized for 58mm / 80mm thermal receipts and printed invoices
 */
export const ProdxReceiptLogo: React.FC<{
  customLogoUrl?: string | null;
  paperWidth?: '58mm' | '80mm';
  className?: string;
}> = ({ customLogoUrl, paperWidth = '80mm', className = '' }) => {
  const heightClass = paperWidth === '58mm' ? 'h-9' : 'h-11';

  if (
    customLogoUrl &&
    customLogoUrl !== DEFAULT_PRODX_LOGO_URL &&
    customLogoUrl !== DEFAULT_PRODX_RECEIPT_LOGO_URL
  ) {
    return (
      <div className={`inline-flex items-center justify-center ${className}`}>
        <img
          src={customLogoUrl}
          alt="Store Logo"
          draggable={false}
          className={`${heightClass} max-w-[200px] object-contain grayscale contrast-200`}
        />
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center justify-center ${className}`}>
      <img
        src={DEFAULT_PRODX_RECEIPT_LOGO_URL}
        alt="PRODX POS"
        draggable={false}
        className={`${heightClass} w-auto max-w-[220px] object-contain`}
      />
    </div>
  );
};

export const ProdxLogo: React.FC<ProdxLogoProps> = ({
  variant = 'horizontal',
  size = 'md',
  className = '',
  showTagline = true,
  monochrome = false,
  customLogoUrl,
}) => {
  const { customLogo } = useTheme();
  const { session } = useAuth();

  const effectiveCustomLogo = customLogoUrl !== undefined ? customLogoUrl : customLogo;
  const hasCustomLogo = Boolean(
    effectiveCustomLogo &&
      effectiveCustomLogo !== DEFAULT_PRODX_LOGO_URL &&
      effectiveCustomLogo !== DEFAULT_PRODX_RECEIPT_LOGO_URL
  );
  const storeName = session?.currentStore?.name || 'PRODX POS';
  const cfg = SIZE_MAP[size] ?? SIZE_MAP.md;

  if (variant === 'receipt') {
    return <ProdxReceiptLogo customLogoUrl={effectiveCustomLogo} className={className} />;
  }

  const markNode = hasCustomLogo ? (
    <img
      src={effectiveCustomLogo as string}
      alt={storeName}
      width={cfg.mark}
      height={cfg.mark}
      draggable={false}
      style={{ width: cfg.mark, height: cfg.mark }}
      className={`shrink-0 select-none object-contain ${cfg.radius} ${monochrome ? 'grayscale contrast-200' : ''}`}
    />
  ) : (
    <ProdxVectorMark size={cfg.mark} monochrome={monochrome} className={cfg.radius} />
  );

  if (variant === 'mark') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 ${className}`}>
        {markNode}
      </span>
    );
  }

  if (variant === 'full') {
    return (
      <div className={`inline-flex flex-col items-center text-center ${cfg.gap} ${className}`}>
        {markNode}
        <div className="min-w-0">
          <div className={`font-extrabold tracking-tight text-text leading-tight truncate ${cfg.title}`}>
            {hasCustomLogo ? storeName : 'PRODX POS'}
          </div>
          {showTagline && (
            <div className={`font-medium uppercase tracking-widest text-text/60 leading-tight truncate mt-0.5 ${cfg.tagline}`}>
              {hasCustomLogo ? 'Powered by PRODX POS' : 'Enterprise Point of Sale'}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center min-w-0 ${cfg.gap} ${className}`}>
      {markNode}
      <div className="min-w-0">
        <div className={`font-extrabold tracking-tight text-text leading-tight truncate ${cfg.title}`}>
          {hasCustomLogo ? storeName : 'PRODX POS'}
        </div>
        {showTagline && (
          <div className={`font-medium uppercase tracking-wider text-text/60 leading-tight truncate ${cfg.tagline}`}>
            {hasCustomLogo ? 'PRODX POS' : 'Enterprise POS'}
          </div>
        )}
      </div>
    </div>
  );
};
