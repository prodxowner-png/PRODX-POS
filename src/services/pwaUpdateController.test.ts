import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPwaUpdateController,
  type RegisterSWOptionsLike,
  type WaitingServiceWorkerLike,
} from './pwaUpdateController';

function createFakeWaitingWorker(initialState = 'installed') {
  let state = initialState;
  const listeners = new Set<() => void>();
  const worker: WaitingServiceWorkerLike = {
    get state() {
      return state;
    },
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
  };
  return {
    worker,
    transitionTo(nextState: string) {
      state = nextState;
      listeners.forEach((listener) => listener());
    },
  };
}

test('applyUpdate triggers strictly one reload even if onNeedReload fires while applying', async () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let reloadCalls = 0;
  let updateSwCalls = 0;
  const fakeWorker = createFakeWaitingWorker('installed');

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async (reloadPage) => {
        updateSwCalls += 1;
        assert.equal(reloadPage, false);
        // Simulate vite-plugin-pwa invoking onNeedReload during activation
        capturedOptions?.onNeedReload?.();
        fakeWorker.transitionTo('activated');
      };
    },
    reload: () => {
      reloadCalls += 1;
    },
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
  });

  controller.start();
  assert.ok(capturedOptions);
  capturedOptions!.onRegisteredSW?.('/sw.js', {
    waiting: fakeWorker.worker,
    update: async () => undefined,
  });
  capturedOptions!.onNeedRefresh?.();
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: true, isApplying: false });

  await controller.applyUpdate();

  assert.equal(updateSwCalls, 1);
  assert.equal(reloadCalls, 1);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: false, isApplying: false });
});

test('onNeedReload never reloads when update was not initiated by this tab', () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let reloadCalls = 0;

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async () => undefined;
    },
    reload: () => {
      reloadCalls += 1;
    },
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
  });

  controller.start();
  capturedOptions!.onNeedRefresh?.();
  capturedOptions!.onNeedReload?.();

  assert.equal(reloadCalls, 0);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: true, isApplying: false });
});

test('applyUpdate does not reload and resets applying state when waiting worker becomes redundant', async () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let reloadCalls = 0;
  const fakeWorker = createFakeWaitingWorker('installed');

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async () => {
        fakeWorker.transitionTo('redundant');
      };
    },
    reload: () => {
      reloadCalls += 1;
    },
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
  });

  controller.start();
  capturedOptions!.onRegisteredSW?.('/sw.js', {
    waiting: fakeWorker.worker,
    update: async () => undefined,
  });
  capturedOptions!.onNeedRefresh?.();

  await assert.rejects(
    () => controller.applyUpdate(),
    /replaced before activation/,
  );

  assert.equal(reloadCalls, 0);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: true, isApplying: false });
});

test('applyUpdate safely reloads when another tab activated the worker and onNeedReload fired', async () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let reloadCalls = 0;
  let updateSwCalls = 0;
  const fakeWorker = createFakeWaitingWorker('installed');
  let waiting: WaitingServiceWorkerLike | null = fakeWorker.worker;

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async () => {
        updateSwCalls += 1;
      };
    },
    reload: () => {
      reloadCalls += 1;
    },
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
  });

  controller.start();
  capturedOptions!.onRegisteredSW?.('/sw.js', {
    get waiting() {
      return waiting;
    },
    update: async () => undefined,
  });
  capturedOptions!.onNeedRefresh?.();

  // Another tab activates the waiting worker -> waiting becomes null and onNeedReload fires.
  waiting = null;
  capturedOptions!.onNeedReload?.();

  // Still must NOT auto-reload while this tab has not passed safety gates.
  assert.equal(reloadCalls, 0);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: true, isApplying: false });

  // Once the user triggers applyUpdate(), it reloads cleanly without failing on missing waiting worker.
  await controller.applyUpdate();

  assert.equal(updateSwCalls, 0);
  assert.equal(reloadCalls, 1);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: false, isApplying: false });
});

test('applyUpdate safely reloads when observed waiting worker activated in another tab without onNeedReload', async () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let reloadCalls = 0;
  let updateSwCalls = 0;
  const fakeWorker = createFakeWaitingWorker('installed');
  let waiting: WaitingServiceWorkerLike | null = fakeWorker.worker;

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async () => {
        updateSwCalls += 1;
      };
    },
    reload: () => {
      reloadCalls += 1;
    },
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
  });

  controller.start();
  capturedOptions!.onRegisteredSW?.('/sw.js', {
    get waiting() {
      return waiting;
    },
    update: async () => undefined,
  });
  capturedOptions!.onNeedRefresh?.();

  // Another tab activates the worker with clientsClaim: false (no onNeedReload in this tab).
  fakeWorker.transitionTo('activated');
  waiting = null;

  await controller.applyUpdate();

  assert.equal(updateSwCalls, 0);
  assert.equal(reloadCalls, 1);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: false, isApplying: false });
});

test('applyUpdate clears stale updateAvailable when waiting worker disappears without activation', async () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let reloadCalls = 0;
  let updateRegistrationCalls = 0;
  const fakeWorker = createFakeWaitingWorker('installed');
  let waiting: WaitingServiceWorkerLike | null = fakeWorker.worker;

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async () => undefined;
    },
    reload: () => {
      reloadCalls += 1;
    },
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
  });

  controller.start();
  capturedOptions!.onRegisteredSW?.('/sw.js', {
    get waiting() {
      return waiting;
    },
    update: async () => {
      updateRegistrationCalls += 1;
    },
  });
  capturedOptions!.onNeedRefresh?.();

  fakeWorker.transitionTo('redundant');
  waiting = null;

  await assert.rejects(
    () => controller.applyUpdate(),
    /no longer available/,
  );

  assert.ok(updateRegistrationCalls >= 1);
  assert.equal(reloadCalls, 0);
  assert.deepEqual(controller.getSnapshot(), { updateAvailable: false, isApplying: false });
});

test('onRegisteredSW deduplicates startup check and runs periodic checks cleanly until stop()', async () => {
  let capturedOptions: RegisterSWOptionsLike | null = null;
  let updateRegistrationCalls = 0;
  let scheduledTick: (() => void) | null = null;
  let clearedInterval = false;

  const controller = createPwaUpdateController({
    registerSW: (options) => {
      capturedOptions = options;
      return async () => undefined;
    },
    reload: () => undefined,
    fetchImpl: async () => ({ ok: true }),
    isOnline: () => true,
    periodicUpdateIntervalMs: 60_000,
    setIntervalFn: (cb) => {
      scheduledTick = cb;
      return 123 as unknown as ReturnType<typeof setInterval>;
    },
    clearIntervalFn: () => {
      clearedInterval = true;
    },
  });

  controller.start();
  capturedOptions!.onRegisteredSW?.('/sw.js', {
    waiting: null,
    update: async () => {
      updateRegistrationCalls += 1;
    },
  });

  // Allow initial microtask fetch+update to settle
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(updateRegistrationCalls, 1);
  assert.ok(scheduledTick);

  // Trigger a periodic 45-min-style check
  scheduledTick!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(updateRegistrationCalls, 2);

  controller.stop();
  assert.equal(clearedInterval, true);
});
