import assert from 'node:assert/strict';
import test from 'node:test';
import type { CustomerDisplayState } from './customerDisplayChannel';

test('customer display state stays ephemeral and synchronizes only through BroadcastChannel', async () => {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const storageAccesses: string[] = [];

  class MockBroadcastChannel {
    static instances: MockBroadcastChannel[] = [];
    readonly posted: unknown[] = [];
    onmessage: ((event: MessageEvent) => void) | null = null;

    constructor(readonly name: string) {
      MockBroadcastChannel.instances.push(this);
    }

    postMessage(data: unknown) {
      this.posted.push(data);
    }

    close() {}
  }

  const fakeWindow = {
    BroadcastChannel: MockBroadcastChannel,
    addEventListener: () => {
      throw new Error('persistent storage listeners must not be registered');
    },
    localStorage: {
      getItem: () => { storageAccesses.push('getItem'); return null; },
      setItem: () => { storageAccesses.push('setItem'); },
      removeItem: () => { storageAccesses.push('removeItem'); },
    },
  } as unknown as Window;

  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
  globalThis.BroadcastChannel = MockBroadcastChannel as unknown as typeof BroadcastChannel;

  try {
    const { customerDisplayService } = await import('./customerDisplayChannel');
    const state = {
      status: 'payment_promptpay',
      storeName: 'Test Store',
      items: [],
      totals: {},
      activePayment: { method: 'qr_digital', amountDueCents: 12500, currency: 'THB', promptPayPayload: 'test-payload' },
      lastUpdated: '2026-12-13T00:00:00.000Z',
    } as unknown as CustomerDisplayState;
    const received: CustomerDisplayState[] = [];
    const unsubscribe = customerDisplayService.subscribe((value) => received.push(value));

    customerDisplayService.publish(state);

    assert.deepEqual(received, [state]);
    assert.deepEqual(MockBroadcastChannel.instances[0].posted, [state]);
    assert.equal(customerDisplayService.getStoredState(), state);

    const remoteState = { ...state, status: 'completed' } as CustomerDisplayState;
    MockBroadcastChannel.instances[0].onmessage?.({ data: remoteState } as MessageEvent);
    assert.deepEqual(received, [state, remoteState]);
    assert.equal(customerDisplayService.getStoredState(), remoteState);
    assert.deepEqual(storageAccesses, []);

    unsubscribe();
  } finally {
    globalThis.BroadcastChannel = originalBroadcastChannel;
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});
