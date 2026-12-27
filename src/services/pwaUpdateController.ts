export interface PwaUpdateSnapshot {
  readonly updateAvailable: boolean;
  readonly isApplying: boolean;
}

export interface WaitingServiceWorkerLike {
  readonly state: string;
  addEventListener(type: 'statechange', listener: () => void): void;
  removeEventListener(type: 'statechange', listener: () => void): void;
}

export interface ServiceWorkerRegistrationLike {
  readonly waiting: WaitingServiceWorkerLike | null;
  readonly installing?: unknown;
  update(): Promise<unknown>;
}

export interface RegisterSWOptionsLike {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onNeedReload?: () => void;
  onRegisterError?: (error: unknown) => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistrationLike | undefined) => void;
}

export interface PwaUpdateControllerDeps {
  registerSW: (options: RegisterSWOptionsLike) => (reloadPage?: boolean) => Promise<void>;
  reload: () => void;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<{ ok: boolean }>;
  isOnline?: () => boolean;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  setIntervalFn?: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
  activationTimeoutMs?: number;
  periodicUpdateIntervalMs?: number;
  visibilityCheckCooldownMs?: number;
  logError?: (message: string, error: unknown) => void;
  logWarn?: (message: string, error: unknown) => void;
}

export interface PwaUpdateController {
  subscribe(listener: () => void): () => void;
  getSnapshot(): PwaUpdateSnapshot;
  start(): void;
  stop(): void;
  applyUpdate(): Promise<void>;
}

export function createPwaUpdateController(deps: PwaUpdateControllerDeps): PwaUpdateController {
  const {
    registerSW,
    reload,
    fetchImpl = (input, init) => fetch(input, init),
    isOnline = () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
    setTimeoutFn = (cb, ms) => setTimeout(cb, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
    setIntervalFn = (cb, ms) => setInterval(cb, ms),
    clearIntervalFn = (id) => clearInterval(id),
    activationTimeoutMs = 20_000,
    periodicUpdateIntervalMs = 45 * 60 * 1000,
    visibilityCheckCooldownMs = 5 * 60 * 1000,
    logError = (message, error) => console.error(message, error),
    logWarn = (message, error) => console.warn(message, error),
  } = deps;

  const listeners = new Set<() => void>();
  let snapshot: PwaUpdateSnapshot = Object.freeze({ updateAvailable: false, isApplying: false });
  let updateServiceWorker: ((reloadPage?: boolean) => Promise<void>) | null = null;
  let serviceWorkerRegistration: ServiceWorkerRegistrationLike | null = null;
  let observedWaitingWorker: WaitingServiceWorkerLike | null = null;
  let activatedExternally = false;
  let hasReloaded = false;
  let cleanupScheduledChecks: (() => void) | null = null;
  let lastRefreshAttemptAt = 0;

  function publish(next: PwaUpdateSnapshot): void {
    snapshot = Object.freeze(next);
    listeners.forEach((listener) => listener());
  }

  function reloadOnce(): void {
    if (hasReloaded) return;
    hasReloaded = true;
    reload();
  }

  function trackWaitingWorker(worker: WaitingServiceWorkerLike | null | undefined): void {
    if (worker) {
      observedWaitingWorker = worker;
    }
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    getSnapshot(): PwaUpdateSnapshot {
      return snapshot;
    },

    start(): void {
      if (updateServiceWorker) return;

      updateServiceWorker = registerSW({
        immediate: true,
        onNeedRefresh: () => {
          trackWaitingWorker(serviceWorkerRegistration?.waiting);
          publish({ updateAvailable: true, isApplying: false });
        },
        onNeedReload: () => {
          // Reload is owned exclusively by applyUpdate() after user-triggered safety checks.
          // Never auto-reload here, but record external activation so applyUpdate() can safely reload.
          if (!snapshot.isApplying) {
            activatedExternally = true;
            publish({ updateAvailable: true, isApplying: false });
          }
        },
        onRegisterError: (error) => {
          logError('[PWA] Service worker registration failed:', error);
        },
        onRegisteredSW: (swUrl, registration) => {
          if (!registration) return;
          serviceWorkerRegistration = registration;
          trackWaitingWorker(registration.waiting);
          cleanupScheduledChecks?.();
          cleanupScheduledChecks = null;

          const refresh = async (respectCooldown = false) => {
            if (!isOnline() || registration.installing || snapshot.isApplying) return;
            const now = Date.now();
            if (respectCooldown && now - lastRefreshAttemptAt < visibilityCheckCooldownMs) {
              return;
            }
            lastRefreshAttemptAt = now;

            try {
              const response = await fetchImpl(swUrl, {
                cache: 'no-store',
                headers: { 'cache-control': 'no-cache' },
              });

              if (response.ok) {
                await registration.update();
              }
            } catch (error) {
              // Offline or transient network failure: keep the current service worker.
              logWarn('[PWA] Background update check failed:', error);
            }
          };

          // Single deduplicated startup check (avoid calling registration.update() twice on boot)
          void refresh(false);

          const cleanups: Array<() => void> = [];
          const hasBrowserRuntime = typeof window !== 'undefined' && typeof document !== 'undefined';
          const useCustomInterval = deps.setIntervalFn !== undefined;

          if ((hasBrowserRuntime || useCustomInterval) && periodicUpdateIntervalMs > 0) {
            const intervalId = setIntervalFn(() => {
              if (!hasBrowserRuntime || document.visibilityState === 'visible') {
                void refresh(false);
              }
            }, periodicUpdateIntervalMs);
            cleanups.push(() => clearIntervalFn(intervalId));
          }

          if (hasBrowserRuntime) {
            const handleVisibilityChange = () => {
              if (document.visibilityState === 'visible') {
                void refresh(true);
              }
            };
            const handleOnline = () => {
              void refresh(true);
            };
            document.addEventListener('visibilitychange', handleVisibilityChange);
            window.addEventListener('online', handleOnline);
            cleanups.push(() => {
              document.removeEventListener('visibilitychange', handleVisibilityChange);
              window.removeEventListener('online', handleOnline);
            });
          }

          cleanupScheduledChecks = () => {
            cleanups.forEach((fn) => fn());
          };
        },
      });
    },

    stop(): void {
      cleanupScheduledChecks?.();
      cleanupScheduledChecks = null;
    },

    async applyUpdate(): Promise<void> {
      if (!snapshot.updateAvailable || snapshot.isApplying || !updateServiceWorker) {
        throw new Error('No waiting service worker is ready to apply.');
      }

      let waitingWorker = serviceWorkerRegistration?.waiting ?? null;
      if (!waitingWorker) {
        // Another tab may have already activated the shared waiting worker.
        if (activatedExternally || observedWaitingWorker?.state === 'activated') {
          activatedExternally = false;
          observedWaitingWorker = null;
          publish({ updateAvailable: false, isApplying: false });
          reloadOnce();
          return;
        }

        // Reconcile with the browser registration before failing.
        if (serviceWorkerRegistration) {
          try {
            await serviceWorkerRegistration.update();
          } catch (error) {
            logWarn('[PWA] Update reconciliation failed:', error);
          }
          waitingWorker = serviceWorkerRegistration.waiting ?? null;
        }

        if (!waitingWorker) {
          if (activatedExternally || observedWaitingWorker?.state === 'activated') {
            activatedExternally = false;
            observedWaitingWorker = null;
            publish({ updateAvailable: false, isApplying: false });
            reloadOnce();
            return;
          }
          if (!serviceWorkerRegistration?.installing) {
            observedWaitingWorker = null;
            publish({ updateAvailable: false, isApplying: false });
          }
          throw new Error('The waiting service worker is no longer available. Refresh the update status before retrying.');
        }
      }

      trackWaitingWorker(waitingWorker);
      publish({ ...snapshot, isApplying: true });
      try {
        // Activate only the worker explicitly waiting for this registration.
        await updateServiceWorker(false);
        await new Promise<void>((resolve, reject) => {
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          const cleanup = () => {
            if (timeoutId !== undefined) {
              clearTimeoutFn(timeoutId);
            }
            waitingWorker.removeEventListener('statechange', onStateChange);
          };
          const onStateChange = () => {
            if (waitingWorker.state === 'activated') {
              cleanup();
              resolve();
            } else if (waitingWorker.state === 'redundant') {
              cleanup();
              reject(new Error('The waiting service worker was replaced before activation.'));
            }
          };

          waitingWorker.addEventListener('statechange', onStateChange);
          timeoutId = setTimeoutFn(() => {
            cleanup();
            reject(new Error('Timed out waiting for the new service worker to activate.'));
          }, activationTimeoutMs);
          // Recheck after listener registration to avoid missing a fast state transition.
          onStateChange();
        });

        activatedExternally = false;
        observedWaitingWorker = null;
        publish({ updateAvailable: false, isApplying: false });
        // Sole reload path: reload only this tab after explicit waiting-worker activation.
        // clientsClaim remains disabled so other POS tabs are not forcibly taken over.
        reloadOnce();
      } catch (error) {
        publish({ updateAvailable: true, isApplying: false });
        throw error;
      }
    },
  };
}
