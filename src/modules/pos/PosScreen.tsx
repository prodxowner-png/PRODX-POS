import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { useBreadcrumb, BreadcrumbLevel } from '../../context/BreadcrumbContext';
import { useSound } from '../../context/SoundContext';
import { useSettings } from '../../context/SettingsContext';
import { createCatalogReadApi } from '../../adapters/catalogApiFactory';
import { Product, Category } from '../../domain/catalog';
import { ProductCard } from './ProductCard';
import { CartPanel } from './CartPanel';
import { SearchInput } from '../../components/common/SearchInput';
import { Skeleton } from '../../components/common/Skeleton';
import { EmptyState } from '../../components/common/EmptyState';
import { Drawer } from '../../components/common/Drawer';
import { Modal } from '../../components/common/Modal';
import { Button } from '../../components/common/Button';
import { formatMoney } from '../../domain/money';
import { usePosKeyboardWedgeScanner } from '../../hooks/usePosKeyboardWedgeScanner';
import { playScannerSound } from '../../services/soundService';
import { triggerHaptic } from '../../services/hapticService';
import { BarcodeScannerTesterModal } from './BarcodeScannerTesterModal';
import { QuickPayDrawer } from './QuickPayDrawer';
import { PaymentConfirmationModal } from './PaymentConfirmationModal';
import { PosAiAssistantModal } from './PosAiAssistantModal';
import { PosMobileSwipeDrawer } from './PosMobileSwipeDrawer';
import {
  Barcode,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  AlertCircle,
  Radio,
  Zap,
  CheckCircle2,
  Clipboard,
  Layers,
  Bot,
  Keyboard,
  LayoutGrid,
} from 'lucide-react';

const POS_CATALOG_DENSITY_KEY = 'prodx_pos_catalog_density';

export const PosScreen: React.FC = () => {
  const { session } = useAuth();
  const catalogApi = useMemo(() => session ? createCatalogReadApi(session.token) : null, [session]);
  const { addItem, totals, items, clearCart } = useCart();
  const { addToast } = useToast();
  const { t, language } = useLanguage();
  const { setSubLevels } = useBreadcrumb();
  const { playClick, playSuccess, playWarning, playCriticalAlert } = useSound();
  const prefersReducedMotion = useReducedMotion();

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('cat-all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [barcodeInput, setBarcodeInput] = useState<string>('');
  const [isMobileCartOpen, setIsMobileCartOpen] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<'catalog' | 'cart'>('catalog');
  const [isScannerModalOpen, setIsScannerModalOpen] = useState<boolean>(false);
  const [lastRecognizedProduct, setLastRecognizedProduct] = useState<Product | null>(null);
  const [isQuickPayOpen, setIsQuickPayOpen] = useState<boolean>(false);
  const [isFullPaymentModalOpen, setIsFullPaymentModalOpen] = useState<boolean>(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);

  // Listen for external or cart-triggered quick-pay requests
  useEffect(() => {
    const handleOpenQuickPay = () => setIsQuickPayOpen(true);
    window.addEventListener('prodx:open-quickpay', handleOpenQuickPay);
    return () => window.removeEventListener('prodx:open-quickpay', handleOpenQuickPay);
  }, []);

  // Sync breadcrumbs with POS navigation depth
  useEffect(() => {
    const activeCategoryObj = categories.find((c) => c.id === selectedCategory);
    const levels: BreadcrumbLevel[] = [];

    if (searchQuery.trim()) {
      levels.push({
        id: 'pos-search',
        label: { th: `ค้นหา: "${searchQuery}"`, en: `Search: "${searchQuery}"` },
        onClick: () => setSearchQuery(''),
      });
    } else if (selectedCategory !== 'cat-all' && activeCategoryObj) {
      levels.push({
        id: 'pos-category',
        label: activeCategoryObj.name,
        onClick: () => setSelectedCategory('cat-all'),
      });
    } else {
      levels.push({
        id: 'pos-all',
        label: { th: 'สินค้าทั้งหมด', en: 'All Items' },
        onClick: () => {
          setSelectedCategory('cat-all');
          setSearchQuery('');
        },
      });
    }

    if (items.length > 0) {
      levels.push({
        id: 'pos-cart',
        label: { th: 'ตะกร้าสินค้า', en: 'Active Cart' },
        badge: items.length,
        onClick: () => setIsMobileCartOpen(true),
      });
    }

    setSubLevels(levels);
  }, [selectedCategory, categories, searchQuery, items.length, setSubLevels]);

  // Automatically switch back to Catalog view and close mobile cart drawers if the cart becomes empty (e.g. after clearCart or new sale)
  useEffect(() => {
    if (items.length === 0) {
      if (mobileTab === 'cart') {
        setMobileTab('catalog');
      }
      if (isMobileCartOpen) {
        setIsMobileCartOpen(false);
      }
    }
  }, [items.length, mobileTab, isMobileCartOpen]);

  const [isBulkAddModalOpen, setIsBulkAddModalOpen] = useState<boolean>(false);
  const [bulkBarcodeInput, setBulkBarcodeInput] = useState<string>('');
  const [isBulkAdding, setIsBulkAdding] = useState<boolean>(false);
  const [focusedProductIndex, setFocusedProductIndex] = useState<number>(-1);
  const [catalogDensity, setCatalogDensity] = useState<'comfortable' | 'compact'>(() => {
    if (typeof window === 'undefined') return 'comfortable';
    try {
      return window.localStorage.getItem(POS_CATALOG_DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });
  const catalogGridRef = React.useRef<HTMLDivElement | null>(null);

  const toggleCatalogDensity = useCallback(() => {
    setCatalogDensity((prev) => {
      const next = prev === 'comfortable' ? 'compact' : 'comfortable';
      try {
        window.localStorage.setItem(POS_CATALOG_DENSITY_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Connection monitoring and enabling state
  const [isWindowFocused, setIsWindowFocused] = useState<boolean>(true);
  const [isScannerEnabled, setIsScannerEnabled] = useState<boolean>(true);
  const { config, updateConfig } = useSettings();
  const isKeyboardNavEnabled = config.hardware?.keyboardFocusCapture ?? true;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    
    const handleFocus = () => setIsWindowFocused(true);
    const handleBlur = () => setIsWindowFocused(false);

    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  // Load catalog function
  const loadCatalog = useCallback(async () => {
    if (!session) return;
    setIsLoading(true);
    try {
      const [cats, prods] = await Promise.all([
        catalogApi!.getCategories(session.currentStore.id),
        catalogApi!.getProducts(session.currentStore.id),
      ]);
      setCategories([...cats]);
      setProducts([...prods]);
    } catch (err) {
      console.error('[PosScreen] Failed to load catalog:', err);
      addToast({
        title: language === 'th' ? 'เกิดข้อผิดพลาดในการโหลดแคตตาล็อก' : 'Catalog Load Error',
        message: language === 'th' ? 'ไม่สามารถเชื่อมต่อข้อมูลสินค้าจากเซิร์ฟเวอร์ได้' : 'Unable to fetch store catalog from API adapter.',
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  }, [session, addToast, language]);

  // Load catalog on store change
  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Listen for completed transactions to trigger a full catalog state refresh (e.g. stock levels sync)
  useEffect(() => {
    const handleOrderCompleted = () => {
      loadCatalog();
    };
    window.addEventListener('prodx:order-completed', handleOrderCompleted);
    return () => {
      window.removeEventListener('prodx:order-completed', handleOrderCompleted);
    };
  }, [loadCatalog]);

  // Global Keyboard Wedge Barcode Scanner Hook for the POS module
  const {
    lastScannedBarcode,
    lastScannedProduct,
    lastScannedAt,
    scanCount,
    isScanning,
    isFlashActive,
    activeIndicator,
    simulateScan,
    clearLastScan,
  } = usePosKeyboardWedgeScanner({
    products,
    enabled: isScannerEnabled && !isLoading,
    maxIntervalMs: 50,
    minLength: 3,
    terminatorKeys: ['Enter', 'NumpadEnter', 'Tab'],
    captureInInputs: true,
    preventDefault: true,
    filterValidSkus: true,
    onItemAdded: (prod) => {
      setLastRecognizedProduct(prod);
    },
  });

  // Handle manual form barcode submission
  const handleBarcodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    simulateScan(barcodeInput.trim());
    setBarcodeInput('');
  };

  const handleBulkAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkBarcodeInput.trim() || !session) return;

    setIsBulkAdding(true);
    const codes = bulkBarcodeInput
      .split(/[\s,;\n]+/)
      .map((c) => c.trim())
      .filter((c) => c.length > 0);

    if (codes.length === 0) {
      setIsBulkAdding(false);
      playWarning();
      addToast({
        title: language === 'th' ? 'ไม่มีข้อมูลบาร์โค้ด' : 'No Barcodes Found',
        message: language === 'th' ? 'กรุณาระบุรหัสบาร์โค้ดอย่างน้อย 1 รายการ' : 'Please provide at least one valid barcode entry.',
        type: 'warning',
      });
      return;
    }

    // 1. Resolve all local products first
    const itemsToProcess = codes.map(code => {
      const localProd = products.find(
        (p) =>
          p.barcode.toLowerCase() === code.toLowerCase() ||
          p.sku.toLowerCase() === code.toLowerCase()
      );
      return { code, localProd };
    });

    // 2. For items not found locally, fetch concurrently
    const results = await Promise.all(itemsToProcess.map(async ({ code, localProd }) => {
      if (localProd) return { prod: localProd, code };
      
      try {
        const remoteProd = await catalogApi!.getProductByBarcode(session.currentStore.id, code);
        return { prod: remoteProd || null, code };
      } catch (err) {
        console.error('[BulkAdd] Error loading barcode:', code, err);
        return { prod: null, code };
      }
    }));

    const addedList: Product[] = [];
    const notFoundList: string[] = [];
    const outOfStockList: Product[] = [];

    // 3. Process results synchronously to maintain cart order (mostly) and avoid race conditions in addItem state
    for (const { prod, code } of results) {
      if (prod) {
        if (prod.currentStock <= 0) {
          outOfStockList.push(prod);
        } else {
          addItem(prod, 1, { isBarcodeScan: true });
          addedList.push(prod);
        }
      } else {
        notFoundList.push(code);
      }
    }

    setIsBulkAdding(false);
    setIsBulkAddModalOpen(false);
    setBulkBarcodeInput('');

    if (addedList.length > 0) {
      playScannerSound('success');
      
      let msg = language === 'th'
        ? `เพิ่มสินค้าสำเร็จ ${addedList.length} รายการ`
        : `Successfully added ${addedList.length} items to the cart.`;

      if (outOfStockList.length > 0) {
        msg += language === 'th'
          ? ` (สินค้าหมด ${outOfStockList.length} รายการ)`
          : ` (${outOfStockList.length} items out of stock)`;
      }

      if (notFoundList.length > 0) {
        msg += language === 'th'
          ? ` (ไม่พบ ${notFoundList.length} รายการ: ${notFoundList.slice(0, 3).join(', ')}${notFoundList.length > 3 ? '...' : ''})`
          : ` (${notFoundList.length} not found: ${notFoundList.slice(0, 3).join(', ')}${notFoundList.length > 3 ? '...' : ''})`;
      }

      addToast({
        title: language === 'th' ? 'นำเข้ารหัสบาร์โค้ดแบบกลุ่มสำเร็จ' : 'Bulk Import Complete',
        message: msg,
        type: notFoundList.length > 0 || outOfStockList.length > 0 ? 'warning' : 'success',
      });
    } else {
      playScannerSound('error');
      addToast({
        title: language === 'th' ? 'การนำเข้ารหัสแบบกลุ่มล้มเหลว' : 'Bulk Import Failed',
        message: language === 'th'
          ? `ไม่พบสินค้าหรือสินค้าหมดสต็อกสำหรับบาร์โค้ดที่ระบุ (${codes.length} รหัส)`
          : `No valid or in-stock products found for the provided barcodes (${codes.length} codes).`,
        type: 'error',
      });
    }
  };

  const deferredSearchQuery = React.useDeferredValue(searchQuery);

  // Filter products by selected category and search string
  const filteredProducts = useMemo(() => {
    const q = deferredSearchQuery.toLowerCase().trim();
    return products.filter((p) => {
      const matchesCategory =
        selectedCategory === 'cat-all' || p.categoryId === selectedCategory;
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [products, selectedCategory, deferredSearchQuery]);

  // Reset focus when filtered products change
  useEffect(() => {
    setFocusedProductIndex(-1);
  }, [filteredProducts]);

  // Keyboard navigation for 2D desktop product grid + cashier workstation accelerators
  useEffect(() => {
    const getGridColumnCount = (): number => {
      const el = catalogGridRef.current;
      if (!el || typeof window === 'undefined') return 1;
      const cols = window.getComputedStyle(el).gridTemplateColumns;
      if (!cols || cols === 'none') return 1;
      const count = cols.trim().split(/\s+/).filter(Boolean).length;
      return Math.max(1, count);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if a modal/drawer is open, keyboard nav is disabled, or IME composing
      if (
        isBulkAddModalOpen ||
        isScannerModalOpen ||
        isMobileCartOpen ||
        isQuickPayOpen ||
        isFullPaymentModalOpen ||
        isAiModalOpen ||
        !isKeyboardNavEnabled ||
        e.isComposing
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      const activeTag = document.activeElement?.tagName;
      const isInputFocused =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        activeTag === 'SELECT' ||
        (document.activeElement as HTMLElement | null)?.isContentEditable;

      if (isInputFocused) {
        if (e.key === 'ArrowDown' && document.activeElement?.id === 'pos-search-input' && filteredProducts.length > 0) {
          e.preventDefault();
          (document.activeElement as HTMLElement).blur();
          setFocusedProductIndex(0);
          setTimeout(() => {
            document.getElementById(`product-card-0`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 0);
        }
        return;
      }

      // Desktop Cashier Quick Focus & Checkout Accelerators (Alt+B / Alt+P / Alt+C)
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'b') {
          e.preventDefault();
          document.getElementById('pos-barcode-input')?.focus();
          return;
        }
        if (lower === 'p' && totals.totalItemsCount > 0) {
          e.preventDefault();
          playClick();
          setIsQuickPayOpen(true);
          return;
        }
        if (lower === 'c' && totals.totalItemsCount > 0) {
          e.preventDefault();
          playClick();
          setIsFullPaymentModalOpen(true);
          return;
        }
      }

      // Quick "/" search focus for desktop cashiers
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        document.getElementById('pos-search-input')?.focus();
        return;
      }

      if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        if (filteredProducts.length === 0) return;
        e.preventDefault();

        if (e.key === 'Home') {
          setFocusedProductIndex(0);
          setTimeout(() => {
            document.getElementById('product-card-0')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 0);
          return;
        }
        if (e.key === 'End') {
          const last = filteredProducts.length - 1;
          setFocusedProductIndex(last);
          setTimeout(() => {
            document.getElementById(`product-card-${last}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 0);
          return;
        }

        if (focusedProductIndex === -1) {
          setFocusedProductIndex(0);
          setTimeout(() => {
            document.getElementById('product-card-0')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 0);
          return;
        }

        const cols = getGridColumnCount();
        setFocusedProductIndex((prev) => {
          let next = prev;
          if (e.key === 'ArrowRight') {
            next = Math.min(prev + 1, filteredProducts.length - 1);
          } else if (e.key === 'ArrowLeft') {
            next = Math.max(prev - 1, 0);
          } else if (e.key === 'ArrowDown') {
            next = Math.min(prev + cols, filteredProducts.length - 1);
          } else if (e.key === 'ArrowUp') {
            next = Math.max(prev - cols, 0);
          }

          if (next !== prev) {
            setTimeout(() => {
              document.getElementById(`product-card-${next}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 0);
          }
          return next;
        });
      } else if (e.key === 'Enter') {
        if (focusedProductIndex >= 0 && focusedProductIndex < filteredProducts.length) {
          e.preventDefault();
          const prod = filteredProducts[focusedProductIndex];
          if (prod.currentStock > 0) {
            playScannerSound('click');
            addItem(prod, 1);
          }
        }
      } else if (e.key === 'Escape') {
        setFocusedProductIndex(-1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    filteredProducts,
    focusedProductIndex,
    addItem,
    playClick,
    totals.totalItemsCount,
    isBulkAddModalOpen,
    isScannerModalOpen,
    isMobileCartOpen,
    isQuickPayOpen,
    isFullPaymentModalOpen,
    isAiModalOpen,
    isKeyboardNavEnabled,
  ]);

  return (
    <div
      data-layout-mode="pos-adaptive-grid"
      className="flex-1 grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)] tablet-landscape:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[minmax(0,1fr)_350px] xl:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px] h-full max-h-[100dvh] [@media(max-height:460px)]:max-h-none w-full min-h-0 min-w-0 overflow-hidden [@media(max-height:460px)]:flex [@media(max-height:460px)]:flex-col [@media(max-height:460px)]:overflow-y-auto bg-brand-bg"
    >
      {/* ========================================================================= */}
      {/* GRID AREA 1: POS Controls, Barcode Scanner & Category Toolbar             */}
      {/* (Row 1, Col 1 in both Portrait and Landscape POS Modes)                   */}
      {/* ========================================================================= */}
      <section
        aria-label="POS Controls and Category Filters"
        className="col-start-1 row-start-1 h-auto flex flex-col shrink-0 border-b border-brand-border bg-brand-surface shadow-2xs z-20 min-w-0"
      >
        {/* Short-Landscape Mode Switcher (Catalog vs Cart) — portrait uses PosMobileSwipeDrawer bottom tabs */}
        <div className="hidden [@media(max-height:460px)]:grid lg:hidden px-3 pt-2 pb-1.5 bg-brand-surface border-b border-brand-border/60 grid-cols-2 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileTab('catalog')}
            className={`min-h-[44px] px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              mobileTab === 'catalog'
                ? 'bg-primary text-primary-foreground shadow-2xs'
                : 'bg-brand-bg text-brand-text-secondary hover:text-brand-text border border-brand-border'
            }`}
          >
            <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{language === 'th' ? 'สินค้า (Products)' : 'Products'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('cart')}
            className={`min-h-[44px] px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 relative cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              mobileTab === 'cart'
                ? 'bg-primary text-primary-foreground shadow-2xs'
                : 'bg-brand-bg text-brand-text-secondary hover:text-brand-text border border-brand-border'
            }`}
          >
            <ShoppingCart className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{language === 'th' ? 'ตะกร้า (Cart)' : 'Cart'}</span>
            {totals.totalItemsCount > 0 && (
              <span className="bg-danger text-brand-on-solid tabular-nums text-[10px] font-black h-4 min-w-[16px] px-1 rounded-full flex items-center justify-center shadow-xs shrink-0">
                {totals.totalItemsCount}
              </span>
            )}
          </button>
        </div>

        {/* Search, Hardware Scanner & Category Controls (Collapsed only when viewing Cart tab in Portrait/Short Landscape) */}
        <div
          className={`flex-col shrink-0 min-w-0 ${
            mobileTab === 'cart' ? 'hidden tablet-landscape:flex lg:flex' : 'flex'
          }`}
        >
          {/* Unified Search & Barcode Quick Actions Row */}
          <div className="px-2 pt-2 pb-2 sm:p-3 sm:pb-2 grid grid-cols-1 gap-2 shrink-0 min-w-0">
            <div className="flex items-center sm:flex-wrap gap-2 min-w-0">
              <div className="flex-1 min-w-0 sm:min-w-[180px]">
                <SearchInput
                  id="pos-search-input"
                  name="posSearch"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onClear={() => setSearchQuery('')}
                  placeholder={t.pos.searchPlaceholder}
                />
              </div>

              {/* Compact Mobile-Only Barcode Scanner Trigger (keeps mobile Row 1 single-line at 360px) */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('tap');
                  playScannerSound('click');
                  setIsScannerModalOpen(true);
                }}
                title={language === 'th' ? 'เครื่องสแกนบาร์โค้ดฮาร์ดแวร์ & ตัวจำลอง' : 'Hardware Barcode Scanner & Simulator'}
                aria-label={language === 'th' ? 'เปิดเครื่องสแกนบาร์โค้ด' : 'Open barcode scanner'}
                className="sm:hidden relative min-h-[44px] min-w-[44px] h-11 px-3 rounded-xl border-crisp border border-brand-border bg-brand-surface hover:bg-brand-surface-hover text-brand-text flex items-center justify-center shrink-0 transition-all active:scale-[0.97] motion-reduce:active:scale-100 shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Barcode className="h-5 w-5 text-primary shrink-0" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className={`absolute top-1.5 right-1.5 h-2 w-2 rounded-full ring-2 ring-brand-surface ${
                    !isScannerEnabled
                      ? 'bg-brand-border-strong'
                      : !isWindowFocused
                      ? 'bg-warning'
                      : isScanning
                      ? 'bg-primary animate-ping motion-reduce:animate-none'
                      : 'bg-success'
                  }`}
                />
              </button>

              <div className="hidden sm:flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
              {/* AI Cashier Assistant Button (44px+ touch target) */}
              <button
                type="button"
                id="pos-header-ai-assistant-btn"
                onClick={() => {
                  playScannerSound('click');
                  setIsAiModalOpen(true);
                }}
                title={language === 'th' ? 'ผู้ช่วย AI แคชเชียร์ (แนะนำสินค้า & อัพเซลล์)' : 'AI Cashier Assistant & Upselling'}
                aria-label={language === 'th' ? 'ผู้ช่วย AI แคชเชียร์' : 'AI Cashier Assistant'}
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs transition-all shrink-0 active:scale-95 motion-reduce:active:scale-100 shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Sparkles className="h-4 w-4 text-cta shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline font-bold whitespace-nowrap">
                  {language === 'th' ? 'AI ผู้ช่วย' : 'AI Assistant'}
                </span>
              </button>

              {/* Quick-Pay Action Trigger for Store Managers (44px+ touch target) */}
              <button
                type="button"
                id="pos-header-quickpay-btn"
                disabled={totals.totalItemsCount === 0}
                onClick={() => {
                  if (totals.totalItemsCount === 0) {
                    playWarning();
                    return;
                  }
                  playClick();
                  triggerHaptic('medium');
                  setIsQuickPayOpen(true);
                }}
                title={language === 'th' ? 'ชำระด่วนสำหรับผู้จัดการ (แตะครั้งเดียว)' : 'Manager Quick-Pay (1-Tap Checkout)'}
                aria-label={language === 'th' ? 'จ่ายด่วน (Quick-Pay)' : 'Quick-Pay'}
                className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border-crisp border flex items-center justify-center gap-1.5 font-bold text-xs transition-all shrink-0 active:scale-95 motion-reduce:active:scale-100 shadow-2xs whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                  totals.totalItemsCount > 0
                    ? 'bg-amber-500 hover:bg-amber-400 text-black border-amber-400/90 ring-1 ring-amber-400/40 cursor-pointer'
                    : 'bg-card text-text/40 border-border/40 cursor-not-allowed opacity-60'
                }`}
              >
                <Zap className={`h-4 w-4 fill-current shrink-0 ${totals.totalItemsCount > 0 ? 'text-black' : 'text-current'}`} aria-hidden="true" />
                <span className="hidden md:inline font-black whitespace-nowrap">
                  {language === 'th' ? 'จ่ายด่วน' : 'Quick-Pay'}
                </span>
                {totals.totalItemsCount > 0 && (
                  <span className="text-[10px] font-mono tabular-nums font-black px-1.5 py-0.5 rounded bg-black/15 text-black">
                    {formatMoney(totals.grandTotal)}
                  </span>
                )}
              </button>

              {/* Bulk Barcode Import Trigger (44px+ touch target) */}
              <button
                type="button"
                onClick={() => {
                  playScannerSound('click');
                  setIsBulkAddModalOpen(true);
                }}
                title={language === 'th' ? 'นำเข้าบาร์โค้ดแบบกลุ่ม' : 'Bulk Barcode Import'}
                aria-label={language === 'th' ? 'นำเข้าบาร์โค้ดแบบกลุ่ม' : 'Bulk Barcode Import'}
                className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl bg-card hover:bg-background border-crisp border border-border text-text/70 hover:text-text transition-colors cursor-pointer flex items-center justify-center shrink-0 active:scale-95 shadow-2xs"
              >
                <Clipboard className="h-4 w-4" aria-hidden="true" />
              </button>

              {/* Desktop Catalog Density Toggle (Comfortable vs Compact SKU Grid) */}
              <button
                type="button"
                aria-pressed={catalogDensity === 'compact'}
                onClick={() => {
                  playScannerSound('click');
                  toggleCatalogDensity();
                }}
                title={
                  catalogDensity === 'compact'
                    ? language === 'th'
                      ? 'สลับเป็นตารางสินค้าขนาดปกติ (Comfortable)'
                      : 'Switch to Comfortable Product Grid'
                    : language === 'th'
                    ? 'สลับเป็นตารางสินค้าความหนาแน่นสูง (Compact)'
                    : 'Switch to Compact High-Density Grid'
                }
                aria-label={
                  catalogDensity === 'compact'
                    ? language === 'th'
                      ? 'มุมมองแคตตาล็อกแบบกระชับเปิดอยู่ คลิกเพื่อสลับเป็นปกติ'
                      : 'Compact catalog view active; switch to comfortable'
                    : language === 'th'
                    ? 'สลับเป็นมุมมองแคตตาล็อกแบบกระชับ'
                    : 'Switch to compact catalog view'
                }
                className={`hidden lg:flex min-h-[44px] min-w-[44px] px-2.5 rounded-xl border-crisp border transition-colors cursor-pointer items-center justify-center gap-1.5 shrink-0 active:scale-95 shadow-2xs text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                  catalogDensity === 'compact'
                    ? 'bg-primary/10 border-primary/35 text-primary'
                    : 'bg-card hover:bg-background border-border text-text/70 hover:text-text'
                }`}
              >
                <LayoutGrid className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden 2xl:inline whitespace-nowrap">
                  {catalogDensity === 'compact'
                    ? language === 'th' ? 'กระชับ' : 'Compact'
                    : language === 'th' ? 'ปกติ' : 'Standard'}
                </span>
              </button>

              {/* Keyboard Nav Toggle (44px+ touch target) */}
              <button
                type="button"
                aria-pressed={isKeyboardNavEnabled}
                onClick={() => {
                  playScannerSound('click');
                  updateConfig({ hardware: { ...config.hardware, keyboardFocusCapture: !isKeyboardNavEnabled } });
                }}
                title={language === 'th' ? 'สลับเปิด-ปิดระบบควบคุมด้วยคีย์บอร์ด' : 'Toggle Keyboard Navigation'}
                aria-label={language === 'th' ? 'สลับเปิด-ปิดระบบควบคุมด้วยคีย์บอร์ด' : 'Toggle Keyboard Navigation'}
                className={`min-h-[44px] min-w-[44px] px-2.5 rounded-xl border-crisp border transition-colors cursor-pointer flex items-center justify-center shrink-0 active:scale-95 shadow-2xs ${
                  isKeyboardNavEnabled 
                    ? 'bg-primary/10 border-primary/30 text-primary' 
                    : 'bg-card hover:bg-background border-border text-text/40 hover:text-text/70'
                }`}
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
              </button>

              {/* Hardware Scanner Status & Simulator Launcher (44px+ touch targets) */}
              <div className="flex items-center gap-1 bg-card border-crisp border border-border rounded-xl px-1.5 min-h-[44px] shrink-0 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setIsScannerModalOpen(true)}
                  title={language === 'th' ? 'เครื่องสแกนบาร์โค้ดฮาร์ดแวร์ & ตัวจำลอง' : 'Hardware Barcode Scanner & Simulator'}
                  aria-label={language === 'th' ? 'เครื่องสแกนบาร์โค้ดฮาร์ดแวร์และตัวจำลอง' : 'Hardware Barcode Scanner & Simulator'}
                  className="min-h-[40px] min-w-[44px] px-2 hover:bg-background text-text/70 hover:text-text flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer rounded-lg transition-all"
                >
                  <div className="relative flex items-center justify-center">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        !isScannerEnabled
                          ? 'bg-border dark:bg-background'
                          : !isWindowFocused
                          ? 'bg-amber-500'
                          : isScanning
                          ? 'bg-primary animate-ping motion-reduce:animate-none'
                          : 'bg-emerald-500'
                      }`}
                    />
                  </div>

                  <div className="hidden sm:flex flex-col text-left justify-center">
                    <span className="text-[8px] text-text/50 uppercase font-bold tracking-wider leading-none">
                      {language === 'th' ? 'สแกนเนอร์' : 'HID'}
                    </span>
                    <span className="text-[9px] font-bold text-text leading-tight">
                      {!isScannerEnabled ? (
                        <span className="text-text/50">{language === 'th' ? 'ปิด' : 'Off'}</span>
                      ) : !isWindowFocused ? (
                        <span className="text-amber-500">{language === 'th' ? 'ไม่โฟกัส' : 'Unfocused'}</span>
                      ) : (
                        <span className="text-emerald-500">{language === 'th' ? 'พร้อม' : 'Ready'}</span>
                      )}
                    </span>
                  </div>
                </button>

                <div className="h-4 w-px bg-border border-crisp mx-0.5" />

                <button
                  type="button"
                  role="switch"
                  aria-checked={isScannerEnabled}
                  aria-label={
                    isScannerEnabled
                      ? language === 'th'
                        ? 'หยุดเครื่องสแกนบาร์โค้ดชั่วคราว'
                        : 'Pause scanner listener'
                      : language === 'th'
                      ? 'เปิดใช้งานเครื่องสแกนบาร์โค้ด'
                      : 'Activate scanner listener'
                  }
                  onClick={() => {
                    playScannerSound('click');
                    setIsScannerEnabled(!isScannerEnabled);
                    addToast({
                      title: language === 'th' ? 'อัปเดตสแกนเนอร์ฮาร์ดแวร์' : 'Scanner Config Updated',
                      message: !isScannerEnabled
                        ? language === 'th'
                          ? 'เปิดใช้งานการดักฟังคีย์บอร์ดแล้ว'
                          : 'Keyboard wedge listener active.'
                        : language === 'th'
                        ? 'ปิดใช้งานเครื่องสแกนชั่วคราวแล้ว'
                        : 'Wedge listener paused to bypass keyboard interrupts.',
                      type: 'info',
                    });
                  }}
                  title={
                    isScannerEnabled
                      ? language === 'th'
                        ? 'คลิกเพื่อหยุดสแกนชั่วคราว'
                        : 'Pause scanner listener'
                      : language === 'th'
                      ? 'คลิกเพื่อเปิดสแกนเนอร์'
                      : 'Activate scanner listener'
                  }
                  className="min-h-[40px] min-w-[44px] px-1.5 flex items-center justify-center text-text/50 hover:text-text transition-colors cursor-pointer rounded-lg hover:bg-background"
                >
                  <div
                    className={`w-7 h-4 rounded-full p-0.5 transition-colors duration-200 ease-in-out ${
                      isScannerEnabled ? 'bg-emerald-500' : 'bg-border dark:bg-background'
                    }`}
                  >
                    <div
                      className={`w-3 h-3 rounded-full bg-white shadow-xs transform duration-200 ease-in-out ${
                        isScannerEnabled ? 'translate-x-3' : 'translate-x-0'
                      }`}
                    />
                  </div>
                </button>
              </div>
              </div>
            </div>

            {/* Direct Barcode Quick Scan Input Row (44px+ touch targets; hidden on portrait mobile to avoid duplicate input above fold) */}
            <form onSubmit={handleBarcodeSubmit} className="hidden sm:grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 w-full">
              <div className="relative min-w-0">
                <input
                  id="pos-barcode-input"
                  name="barcode"
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder={language === 'th' ? 'สแกน / กรอกรหัสบาร์โค้ดสินค้า...' : 'Scan / Enter Product Barcode...'}
                  aria-label={language === 'th' ? 'สแกนหรือกรอกรหัสบาร์โค้ดสินค้า' : 'Scan or enter product barcode'}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="w-full min-h-[44px] rounded-xl border-crisp border border-brand-border bg-brand-surface text-base sm:text-xs pl-9 pr-3 py-1 font-mono text-brand-text placeholder-brand-text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary transition-colors"
                />
                <Barcode className="h-4 w-4 text-brand-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              </div>
              <button
                type="submit"
                disabled={!barcodeInput.trim()}
                className="min-h-[44px] min-w-[64px] px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold tracking-wide disabled:opacity-40 cursor-pointer transition-all shrink-0 flex items-center justify-center shadow-2xs active:scale-[0.98] motion-reduce:active:scale-100 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              >
                {language === 'th' ? 'สแกน' : 'Scan'}
              </button>
            </form>
          </div>

          {/* Categories Carousel Bar (44px+ touch targets; snap scrolling & shrink-0 prevents horizontal pill collisions) */}
          <div className="px-2 sm:px-3 py-2 border-t border-brand-border/70 bg-brand-surface/95 flex items-center gap-2 overflow-x-auto overscroll-x-contain snap-x snap-proximity no-scrollbar shrink-0 min-w-0">
            {categories.map((cat) => {
              const isSelected = selectedCategory === cat.id;
              const categoryLabel = cat.id === 'cat-all' ? t.pos.allCategories : cat.name;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    playScannerSound('click');
                    setSelectedCategory(cat.id);
                  }}
                  className={`shrink-0 snap-start min-h-[44px] min-w-[44px] flex items-center justify-center gap-1.5 px-3.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer shadow-2xs active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    isSelected
                      ? 'bg-primary text-primary-foreground border-crisp border border-primary'
                      : 'bg-brand-surface text-brand-text-secondary border-crisp border border-brand-border hover:text-brand-text hover:bg-brand-surface-hover'
                  }`}
                >
                  {cat.color && (
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                  )}
                  <span>{categoryLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* GRID AREA 2: Product Catalog Grid & Portrait Floating Summary             */}
      {/* (Row 2, Col 1 in both Portrait and Landscape POS Modes)                   */}
      {/* ========================================================================= */}
      <section
        aria-label="Product Catalog"
        className={`col-start-1 row-start-2 min-h-0 min-w-0 flex-col relative bg-brand-bg overflow-hidden [@media(max-height:460px)]:overflow-visible [@media(max-height:460px)]:shrink-0 ${
          mobileTab === 'cart' ? 'hidden tablet-landscape:flex lg:flex' : 'flex'
        }`}
      >
        {/* Product Catalog Grid Scroll Area */}
        <div className="pos-catalog-container desktop-scroll-region flex-1 min-h-0 overflow-y-auto overscroll-y-contain [@media(max-height:460px)]:overflow-visible p-2 sm:p-4 pb-[calc(9.5rem+env(safe-area-inset-bottom,0px))] scroll-pb-[calc(9.5rem+env(safe-area-inset-bottom,0px))] tablet-landscape:pb-6 tablet-landscape:scroll-pb-6 lg:pb-16 lg:scroll-pb-16 [@media(max-height:460px)]:pb-6">
          {isLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(175px,1fr))] gap-2 sm:gap-3 content-start items-stretch">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-lg border-crisp border border-brand-border bg-brand-surface p-3 space-y-2 shadow-2xs"
                >
                  <Skeleton className="h-3 w-14" />
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                  <div className="pt-2 border-t border-brand-border flex justify-between items-center">
                    <Skeleton className="h-4 w-12" />
                    <Skeleton className="h-6 w-6 rounded-lg" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <EmptyState
              icon={<Search className="h-6 w-6 text-brand-text-muted" aria-hidden="true" />}
              title={language === 'th' ? 'ไม่พบสินค้า' : 'No Products Found'}
              description={
                searchQuery
                  ? language === 'th'
                    ? `ไม่มีสินค้าตรงกับคำค้นหา "${searchQuery}"`
                    : `No items match the search query "${searchQuery}".`
                  : language === 'th'
                  ? 'ไม่มีสินค้าในหมวดหมู่นี้'
                  : 'No products found in this category.'
              }
              actionLabel={language === 'th' ? 'ล้างตัวกรอง' : 'Clear Filter'}
              onAction={() => {
                setSearchQuery('');
                setSelectedCategory('cat-all');
              }}
              className="my-8 max-w-md mx-auto"
            />
          ) : (
            <div
              ref={catalogGridRef}
              className={`grid grid-cols-2 content-start items-stretch ${
                catalogDensity === 'compact'
                  ? 'sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2'
                  : 'sm:grid-cols-[repeat(auto-fill,minmax(175px,1fr))] xl:grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-2 sm:gap-3'
              }`}
            >
              {filteredProducts.map((product, index) => (
                <ProductCard
                  key={product.id}
                  id={`product-card-${index}`}
                  product={product}
                  density={catalogDensity}
                  isFocused={index === focusedProductIndex}
                  onAddToCart={(p) => {
                    playScannerSound('click');
                    addItem(p, 1);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ========================================================================= */}
      {/* GRID AREA 3: Cart & Checkout Panel                                        */}
      {/* (Row 2, Col 1 in Portrait Cart Tab | Col 2, Row-Span 2 in POS Landscape)  */}
      {/* ========================================================================= */}
      <aside
        aria-label="Order Cart and Checkout Panel"
        className={`w-full h-full min-h-0 min-w-0 border-l border-brand-border bg-brand-surface overflow-hidden pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] tablet-landscape:pb-0 lg:pb-0 [@media(max-height:460px)]:pb-4 [@media(max-height:460px)]:h-auto [@media(max-height:460px)]:overflow-visible [@media(max-height:460px)]:border-l-0 ${
          mobileTab === 'cart'
            ? 'col-start-1 row-start-2 flex flex-col'
            : 'hidden'
        } tablet-landscape:flex tablet-landscape:flex-col tablet-landscape:col-start-2 tablet-landscape:row-start-1 tablet-landscape:row-span-2 lg:flex lg:flex-col lg:col-start-2 lg:row-start-1 lg:row-span-2`}
      >
        <CartPanel onOpenQuickPay={() => setIsQuickPayOpen(true)} />
      </aside>

      {/* Persistent, Swipeable Mobile-Optimized Bottom Navigation Drawer (Products, Cart, Payment, Shift) */}
      <PosMobileSwipeDrawer
        activeView={mobileTab}
        onChangeView={setMobileTab}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        onOpenQuickPay={() => setIsQuickPayOpen(true)}
        onOpenFullPayment={() => setIsFullPaymentModalOpen(true)}
        onOpenScanner={() => setIsScannerModalOpen(true)}
        onOpenAiAssistant={() => setIsAiModalOpen(true)}
      />

      {/* Mobile Cart Drawer */}
      <Drawer
        isOpen={isMobileCartOpen}
        onClose={() => setIsMobileCartOpen(false)}
        title={t.pos.cartTitle}
        side="right"
        width="w-full sm:max-w-md"
        noPadding={true}
      >
        <div className="h-full flex flex-col pb-[env(safe-area-inset-bottom,0px)]">
          <CartPanel
            onOpenQuickPay={() => {
              setIsMobileCartOpen(false);
              setIsQuickPayOpen(true);
            }}
          />
        </div>
      </Drawer>

      {/* Quick-Pay Slide-Over Drawer for Managers */}
      <QuickPayDrawer
        isOpen={isQuickPayOpen}
        onClose={() => setIsQuickPayOpen(false)}
        onOpenFullPaymentModal={() => {
          setIsQuickPayOpen(false);
          setIsFullPaymentModalOpen(true);
        }}
        onOrderCompleted={() => {
          playSuccess();
        }}
      />

      {/* Full Payment Modal fallback for split/complex payment */}
      <PaymentConfirmationModal
        isOpen={isFullPaymentModalOpen}
        onClose={() => setIsFullPaymentModalOpen(false)}
        onOrderCompleted={() => {
          playSuccess();
        }}
      />

      {/* Barcode Scanner Simulator & Testing Modal */}
      <BarcodeScannerTesterModal
        isOpen={isScannerModalOpen}
        onClose={() => setIsScannerModalOpen(false)}
        products={products}
        onSimulateScan={(code) => {
          simulateScan(code);
        }}
        lastScannedBarcode={lastScannedBarcode}
        lastScannedAt={lastScannedAt}
        scanCount={scanCount}
      />

      {/* Bulk Add Barcodes Modal */}
      <Modal
        isOpen={isBulkAddModalOpen}
        onClose={() => {
          if (!isBulkAdding) {
            setIsBulkAddModalOpen(false);
            setBulkBarcodeInput('');
          }
        }}
        title={language === 'th' ? 'วางบาร์โค้ดแบบกลุ่ม (Bulk Barcode Import)' : 'Bulk Barcode Import'}
      >
        <form onSubmit={handleBulkAdd} className="space-y-4">
          <div className="space-y-1.5 text-left">
            <label htmlFor="pos-bulk-barcodes-input" className="text-xs font-bold text-text/70 uppercase tracking-wider">
              {language === 'th' ? 'รายการรหัสบาร์โค้ด' : 'Barcode Entries List'}
            </label>
            <textarea
              id="pos-bulk-barcodes-input"
              name="bulkBarcodes"
              rows={6}
              value={bulkBarcodeInput}
              onChange={(e) => setBulkBarcodeInput(e.target.value)}
              disabled={isBulkAdding}
              placeholder={
                language === 'th'
                  ? "วางรหัสบาร์โค้ดคั่นด้วยเครื่องหมายจุลภาค (,), บรรทัดใหม่ หรือเว้นวรรค\ne.g. 8851014111223\n8851014111445\n8852024111333"
                  : "Paste barcodes separated by commas (,), spaces, semicolons (;), or newlines\ne.g. 8851014111223, 8851014111445, 8852024111333"
              }
              className="w-full rounded-lg border-crisp border border-border bg-card p-4 text-xs font-mono text-text placeholder-text/40 focus:outline-none focus:ring-2 focus:ring-primary transition-colors resize-none leading-relaxed"
            />
            <p className="text-[10px] text-text/50 leading-normal">
              {language === 'th'
                ? 'ระบบจะจับคู่กับฐานข้อมูลและเพิ่มสินค้าเข้าตะกร้าโดยอัตโนมัติเฉพาะรายการที่มีสต็อกคงเหลือ'
                : 'Matches entries against store catalog and automatically stages them with 1 unit in your cart.'}
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-border">
            <Button
              type="button"
              variant="secondary"
              disabled={isBulkAdding}
              onClick={() => {
                playScannerSound('click');
                setIsBulkAddModalOpen(false);
                setBulkBarcodeInput('');
              }}
              className="text-xs font-bold rounded-lg border-crisp border-border"
            >
              {language === 'th' ? 'ยกเลิก' : 'Cancel'}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isBulkAdding || !bulkBarcodeInput.trim()}
              isLoading={isBulkAdding}
              leftIcon={<Layers className="h-3.5 w-3.5" />}
              className="text-xs font-bold rounded-lg"
            >
              {language === 'th' ? 'นำเข้าและเพิ่มลงรถเข็น' : 'Import & Stage items'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* POS AI Cashier Assistant Modal */}
      <PosAiAssistantModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        products={products}
        onAddProductToCart={(prod) => {
          addItem(prod, 1);
          setIsAiModalOpen(false);
        }}
      />

      {/* Barcode Scan Visual Feedback Overlays */}
      <AnimatePresence>
        {isFlashActive && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
            className="fixed inset-0 pointer-events-none z-[9999] border-[6px] border-success/40 bg-success/[0.015]"
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activeIndicator && (
          <motion.div
            key={activeIndicator.id}
            initial={prefersReducedMotion ? { opacity: 0, x: '-50%' } : { opacity: 0, y: -40, scale: 0.9, x: '-50%' }}
            animate={{ opacity: 1, y: 0, scale: 1, x: '-50%' }}
            exit={prefersReducedMotion ? { opacity: 0, x: '-50%' } : { opacity: 0, y: -20, scale: 0.95, x: '-50%' }}
            transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 24 }}
            className="fixed top-6 left-1/2 -translate-x-1/2 z-[10000] bg-brand-surface text-brand-text shadow-2xl border-crisp border border-brand-border rounded-lg px-4 py-3 flex items-center gap-3 backdrop-blur-md w-[calc(100%-1.5rem)] max-w-xs sm:max-w-sm"
          >
            <div className="h-8 w-8 rounded-full bg-success-subtle text-success-text flex items-center justify-center shrink-0 border border-success/30">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[11px] font-bold truncate text-brand-text leading-tight">{activeIndicator.name}</div>
              <div className="text-[9px] text-brand-text-muted font-mono flex items-center gap-1.5 mt-0.5">
                <Barcode className="h-3.5 w-3.5 opacity-60 shrink-0 text-primary" aria-hidden="true" />
                <span className="truncate">{activeIndicator.barcode}</span>
                <span className="h-1 w-1 rounded-full bg-brand-border shrink-0" aria-hidden="true" />
                <span className="text-success-text font-bold tabular-nums shrink-0">{activeIndicator.price}</span>
              </div>
            </div>
            <div className="bg-success-subtle border border-success/30 text-success-text font-mono tabular-nums font-black text-xs px-2 py-0.5 rounded-lg shrink-0">
              +1
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

