import React from 'react';
import { Product } from '../../domain/catalog';
import { formatMoney } from '../../domain/money';
import { useLanguage } from '../../context/LanguageContext';
import { triggerHaptic } from '../../services/hapticService';
import { AlertCircle, Plus } from 'lucide-react';

export interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product) => void;
  isFocused?: boolean;
  density?: 'comfortable' | 'compact';
  id?: string;
}

export const ProductCard = React.memo<ProductCardProps>(({ product, onAddToCart, isFocused = false, density = 'comfortable', id }) => {
  const { t } = useLanguage();
  const isLowStock = product.currentStock <= product.reorderPoint;
  const isOutOfStock = product.currentStock <= 0;
  const isCompact = density === 'compact';

  return (
    <div
      id={id}
      role="button"
      tabIndex={isOutOfStock ? -1 : 0}
      aria-disabled={isOutOfStock}
      aria-label={`${product.name}, ${formatMoney(product.price)}${isOutOfStock ? ` - ${t.pos.outOfStock}` : ''}`}
      onClick={() => {
        if (!isOutOfStock) {
          triggerHaptic('tap');
          onAddToCart(product);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          if (!isOutOfStock) {
            triggerHaptic('tap');
            onAddToCart(product);
          }
        }
      }}
      className={`group relative h-full w-full min-w-0 theme-btn-radius border-crisp border text-left transition-[transform,border-color,background-color,box-shadow] duration-150 motion-reduce:transition-none select-none flex flex-col justify-between shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 dark:focus-visible:ring-offset-brand-surface ${
        isCompact ? 'min-h-[112px] p-2.5 sm:p-3' : 'min-h-[136px] sm:min-h-[144px] p-3 sm:p-4'
      } ${
        isOutOfStock
          ? 'opacity-55 border-brand-border bg-brand-surface/60 cursor-not-allowed'
          : isFocused
            ? 'ring-2 ring-primary border-primary bg-primary/10 cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 shadow-glow'
            : 'border-brand-border bg-brand-surface hover:border-primary/50 hover:bg-brand-surface-hover hover:shadow-sm cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100'
      }`}
    >
      {/* Top Details */}
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-2 min-w-0">
          <span className="text-mono-xs font-mono text-brand-text-muted font-semibold uppercase truncate min-w-0">
            {product.sku}
          </span>

          {/* Stock indicator badge */}
          {isOutOfStock ? (
            <span className="text-label-xs px-2 py-0.5 rounded-lg bg-danger-subtle text-danger-text border border-danger/25 shrink-0 whitespace-nowrap">
              {t.pos.outOfStock}
            </span>
          ) : isLowStock ? (
            <span className="text-label-xs px-2 py-0.5 rounded-lg bg-amber-500/10 text-warning-text border border-warning/30 inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
              <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="font-mono tabular-nums">{product.currentStock}</span>
            </span>
          ) : (
            <span className="text-label-xs font-medium text-brand-text-muted shrink-0 whitespace-nowrap">
              <span className="font-mono tabular-nums font-bold">{product.currentStock}</span> {t.pos.inStock}
            </span>
          )}
        </div>

        <h3 className={`text-heading-4 text-brand-text line-clamp-2 leading-snug break-words group-hover:text-primary transition-colors ${isCompact ? 'min-h-[2.2rem] text-[13px]' : 'min-h-[2.5rem]'}`}>
          {product.name}
        </h3>

        {product.description && !isCompact && (
          <p className="mt-1 text-caption-sm text-brand-text-muted line-clamp-1 sm:line-clamp-2 leading-snug">
            {product.description}
          </p>
        )}
      </div>

      {/* Bottom Price & Add Action */}
      <div className={`${isCompact ? 'mt-2 pt-1.5' : 'mt-3 pt-2'} border-t border-brand-border flex items-center justify-between gap-2 min-w-0`}>
        <div className="text-mono-md font-mono tabular-nums font-bold text-primary truncate min-w-0">
          {formatMoney(product.price)}
        </div>

        <div
          aria-hidden="true"
          className={`${isCompact ? 'h-8 w-8' : 'h-9 w-9 sm:h-10 sm:w-10'} theme-btn-radius border-crisp border flex items-center justify-center transition-colors shrink-0 shadow-2xs ${
            isOutOfStock
              ? 'bg-brand-bg/50 border-brand-border/60 text-brand-text-muted'
              : 'bg-brand-bg border-brand-border text-brand-text-secondary group-hover:bg-primary group-hover:text-primary-foreground group-hover:border-primary'
          }`}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
});
