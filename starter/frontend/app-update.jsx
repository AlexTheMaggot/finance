import React, { useEffect, useState } from 'react';

const registrationPromise = import.meta.env.PROD && 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((error) => {
    console.warn('Finance service worker registration failed', error);
    return null;
  })
  : null;

function waitForActivation(worker) {
  const serviceWorkers = navigator.serviceWorker;
  const previousController = serviceWorkers.controller;

  return new Promise((resolve, reject) => {
    function cleanup() {
      window.clearTimeout(timer);
      serviceWorkers.removeEventListener('controllerchange', handleControllerChange);
    }

    function handleControllerChange() {
      const controller = serviceWorkers.controller;
      if (!controller || controller === previousController) return;
      cleanup();
      resolve();
    }

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Finance update activation timed out'));
    }, 15_000);

    serviceWorkers.addEventListener('controllerchange', handleControllerChange);
    try {
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function AppUpdate() {
  const [waitingWorker, setWaitingWorker] = useState(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!registrationPromise) return;

    const serviceWorkers = navigator.serviceWorker;
    let registration;
    let installing;
    let checkTimer;
    let disposed = false;

    function syncWaitingWorker() {
      setWaitingWorker(serviceWorkers.controller ? registration.waiting : null);
    }

    function watchInstallation() {
      installing?.removeEventListener('statechange', syncWaitingWorker);
      installing = registration.installing;
      installing?.addEventListener('statechange', syncWaitingWorker);
      syncWaitingWorker();
    }

    function checkForUpdate() {
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      registration.update().catch(() => {});
    }

    registrationPromise.then((result) => {
      if (disposed || !result) return;

      registration = result;
      registration.addEventListener('updatefound', watchInstallation);
      serviceWorkers.addEventListener('controllerchange', syncWaitingWorker);
      window.addEventListener('online', checkForUpdate);
      document.addEventListener('visibilitychange', checkForUpdate);
      checkTimer = window.setInterval(checkForUpdate, 60_000);
      watchInstallation();
      checkForUpdate();
    });

    return () => {
      disposed = true;
      window.clearInterval(checkTimer);
      registration?.removeEventListener('updatefound', watchInstallation);
      installing?.removeEventListener('statechange', syncWaitingWorker);
      serviceWorkers.removeEventListener('controllerchange', syncWaitingWorker);
      window.removeEventListener('online', checkForUpdate);
      document.removeEventListener('visibilitychange', checkForUpdate);
    };
  }, []);

  async function applyUpdate() {
    if (applying) return;
    if (waitingWorker?.state !== 'installed') {
      setWaitingWorker(null);
      return;
    }

    setError('');
    setApplying(true);
    try {
      await waitForActivation(waitingWorker);
      window.location.reload();
    } catch {
      setApplying(false);
      setError('Не удалось обновить приложение. Попробуйте ещё раз.');
    }
  }

  if (!waitingWorker && !applying) return null;

  return (
    <div className="app-update">
      <p role="status">{applying ? 'Обновляю приложение…' : error || 'Доступна новая версия.'}</p>
      <button type="button" onClick={applyUpdate} disabled={applying}>
        Обновить приложение
      </button>
    </div>
  );
}
