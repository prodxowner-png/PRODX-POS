/**
 * PRODX POS - Real-time Customer-Facing Display (CFD) Synchronization Channel
 *
 * Uses BroadcastChannel for ephemeral cross-tab synchronization. Customer,
 * payment, and order state must never be persisted in browser storage.
 */

import { CartLineItem, CartTotals, Customer, Order, PaymentMethod } from '../domain/order';

export interface CustomerDisplayState {
  status: 'idle' | 'scanning' | 'payment_promptpay' | 'payment_card' | 'payment_cash' | 'completed';
  storeName: string;
  storeAddress?: string;
  items: readonly CartLineItem[];
  totals: CartTotals;
  customer?: Customer;
  activePayment?: {
    method: PaymentMethod;
    amountDueCents: number;
    currency: string;
    tenderedCents?: number;
    changeCents?: number;
    promptPayPayload?: string;
  };
  completedOrder?: Order;
  lastUpdated: string;
}

const CHANNEL_NAME = 'prodx_pos_customer_display_channel';

class CustomerDisplayService {
  private channel: BroadcastChannel | null = null;
  private listeners: Set<(state: CustomerDisplayState) => void> = new Set();
  private currentState: CustomerDisplayState | null = null;

  constructor() {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.channel = new BroadcastChannel(CHANNEL_NAME);
        this.channel.onmessage = (event) => {
          if (event.data) {
            this.currentState = event.data;
            this.notifyListeners(event.data);
          }
        };
      } catch (err) {
        console.warn('[CustomerDisplayService] BroadcastChannel init fallback:', err);
      }
    }
  }

  public publish(state: CustomerDisplayState): void {
    this.currentState = state;
    try {
      if (this.channel) {
        this.channel.postMessage(state);
      }
      this.notifyListeners(state);
    } catch (e) {
      console.warn('[CustomerDisplayService] Publish error:', e);
    }
  }

  public subscribe(callback: (state: CustomerDisplayState) => void): () => void {
    this.listeners.add(callback);
    // Immediately emit last known state if present
    if (this.currentState) {
      callback(this.currentState);
    } else {
      const stored = this.getStoredState();
      if (stored) {
        this.currentState = stored;
        callback(stored);
      }
    }

    return () => {
      this.listeners.delete(callback);
    };
  }

  /** Returns only the in-memory state for this page; never reads persistent storage. */
  public getStoredState(): CustomerDisplayState | null {
    return this.currentState;
  }

  private notifyListeners(state: CustomerDisplayState): void {
    this.listeners.forEach((cb) => {
      try {
        cb(state);
      } catch (err) {
        console.error('[CustomerDisplayService] Listener exception:', err);
      }
    });
  }
}

export const customerDisplayService = new CustomerDisplayService();
