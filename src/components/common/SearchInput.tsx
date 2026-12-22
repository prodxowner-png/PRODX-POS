import React, { useRef, useEffect, useId } from 'react';
import { Search, X } from 'lucide-react';

export interface SearchInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  value: string;
  onClear?: () => void;
  hotkeyPrompt?: string;
  placeholder?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  onClear,
  hotkeyPrompt = '/',
  placeholder = 'Search products, SKU, or scan barcode...',
  className = '',
  id,
  name,
  type = 'search',
  'aria-label': ariaLabel,
  ...props
}) => {
  const autoId = useId();
  const inputId = id ?? `search-${autoId}`;
  const inputName = name ?? inputId;
  const inputRef = useRef<HTMLInputElement>(null);

  // Global hotkey listener for quick search focus ('/' only so Ctrl+K remains reserved for CommandPalette)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className={`relative flex items-center w-full ${className}`}>
      <div className="absolute left-3.5 text-text/40 pointer-events-none flex items-center">
        <Search className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
      </div>
      <input
        ref={inputRef}
        id={inputId}
        name={inputName}
        type={type}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        className="w-full min-h-[44px] h-11 rounded-lg border-crisp border border-border bg-card text-text placeholder-text/40 text-base sm:text-sm pl-10.5 pr-14 py-2.5 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors shadow-2xs"
        {...props}
      />
      <div className="absolute right-1 flex items-center gap-1">
        {value ? (
          <button
            type="button"
            onClick={onClear}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-text/40 hover:text-text active:scale-95 transition-all cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            title="Clear search"
            aria-label="Clear search query"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          hotkeyPrompt && (
            <kbd className="hidden sm:inline-flex items-center justify-center mr-2.5 px-2 py-0.5 text-[11px] font-mono font-medium text-text/60 bg-background border border-border border-crisp rounded-md pointer-events-none select-none">
              {hotkeyPrompt}
            </kbd>
          )
        )}
      </div>
    </div>
  );
};
