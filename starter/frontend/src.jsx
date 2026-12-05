import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((error) => {
    console.warn('Finance service worker registration failed', error);
  });
}

function App() {
  const [status, setStatus] = useState('Проверяю подключение…');

  useEffect(() => {
    let controller;
    let retryTimer;

    async function checkConnection() {
      window.clearTimeout(retryTimer);
      controller?.abort();
      if (!navigator.onLine) {
        setStatus('Нет подключения к интернету');
        return;
      }

      controller = new AbortController();
      const { signal } = controller;

      try {
        const response = await fetch('/api/health', { signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Health check failed');
        const health = await response.json();
        if (signal.aborted) return;

        setStatus(health?.status === 'ok' && health.database === 'sqlite'
          ? 'API и база данных работают'
          : 'База данных недоступна');
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof TypeError) {
          setStatus('Нет связи с сервером');
          retryTimer = window.setTimeout(checkConnection, 5000);
        } else {
          setStatus('API недоступно');
        }
      }
    }

    checkConnection();
    window.addEventListener('online', checkConnection);
    window.addEventListener('offline', checkConnection);
    return () => {
      window.clearTimeout(retryTimer);
      controller?.abort();
      window.removeEventListener('online', checkConnection);
      window.removeEventListener('offline', checkConnection);
    };
  }, []);

  return (
    <main>
      <small>ЛИЧНЫЕ ФИНАНСЫ</small>
      <h1>Finance</h1>
      <p>Стартовая версия приложения.</p>
      <p role="status">{status}</p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
