import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppUpdate } from './app-update.jsx';
import { Settings } from './settings.jsx';
import { Wallets } from './wallets.jsx';
import './style.css';

const authHeader = { 'X-Finance-Request': '1' };

const signInErrors = {
  401: 'Неверный логин или пароль.',
  429: 'Слишком много попыток. Попробуйте позже.',
  503: 'Вход пока недоступен.',
};

function LoginForm({ offline, onSignedIn }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function signIn(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError('');
    setSubmitting(true);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        cache: 'no-store',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: form.get('username'),
          password: form.get('password'),
        }),
      });
      if (!response.ok) {
        setError(signInErrors[response.status] ?? 'Не удалось войти. Попробуйте ещё раз.');
        return;
      }

      const { username } = await response.json();
      onSignedIn(username);
    } catch {
      setError('Не удалось связаться с сервером. Попробуйте ещё раз.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="auth-form" method="post" onSubmit={signIn}>
      <label>
        Логин
        <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
      </label>
      <label>
        Пароль
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      <button type="submit" disabled={offline || submitting}>
        {submitting ? 'Вхожу…' : 'Войти'}
      </button>
      {error && <p className="auth-error" role="alert">{error}</p>}
    </form>
  );
}

function ConnectionStatus() {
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

  return <p role="status">{status}</p>;
}

function AppTitle() {
  return (
    <>
      <small>ЛИЧНЫЕ ФИНАНСЫ</small>
      <h1>Finance</h1>
    </>
  );
}

function Home({ username, onSignedOut }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function signOut() {
    setError('');
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        cache: 'no-store',
        headers: authHeader,
      });
      if (!response.ok) throw new Error('Logout failed');
      onSignedOut();
    } catch {
      setError('Не удалось выйти. Попробуйте ещё раз.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <AppTitle />
      <p>Вы вошли как {username}.</p>
      <AppUpdate />
      <Wallets requestHeaders={authHeader} onSessionExpired={onSignedOut} />
      <ConnectionStatus />
      <button className="sign-out" type="button" onClick={signOut} disabled={submitting}>
        {submitting ? 'Выхожу…' : 'Выйти'}
      </button>
      {error && <p className="auth-error" role="alert">{error}</p>}
    </>
  );
}

function currentPage() {
  const hash = window.location.hash.slice(1);
  return ['settings', 'settings/wallets', 'settings/currencies'].includes(hash) ? hash : 'home';
}

function Dashboard({ username, onSignedOut }) {
  const [page, setPage] = useState(currentPage);
  const home = page === 'home';

  useEffect(() => {
    function navigate() {
      setPage(currentPage());
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  return (
    <div className="dashboard-layout">
      <main className="dashboard" key={page}>
        {home ? (
          <Home username={username} onSignedOut={onSignedOut} />
        ) : (
          <Settings page={page} requestHeaders={authHeader} onSessionExpired={onSignedOut} />
        )}
      </main>
      <nav className="mobile-menu" aria-label="Меню приложения">
        <ul>
          <li><a href="#home" aria-current={home ? 'page' : undefined}>Главная</a></li>
          <li><span>Доходы</span></li>
          <li><span>Расходы</span></li>
          <li><a href="#settings" aria-current={!home ? 'page' : undefined}>Настройки</a></li>
        </ul>
      </nav>
    </div>
  );
}

function App() {
  const [session, setSession] = useState({ checking: true });
  const pendingCheck = useRef(null);

  useEffect(() => {
    let retryTimer;

    async function checkSession() {
      window.clearTimeout(retryTimer);
      pendingCheck.current?.abort();
      if (!navigator.onLine) {
        setSession({ offline: true, message: 'Нет подключения к интернету' });
        return;
      }

      const controller = new AbortController();
      pendingCheck.current = controller;
      const { signal } = controller;

      try {
        const response = await fetch('/api/auth/session', { signal, cache: 'no-store' });
        if (signal.aborted) return;
        if (response.status === 401) {
          setSession({});
        } else if (response.ok) {
          const { username } = await response.json();
          if (!signal.aborted) setSession({ username });
        } else {
          setSession({ message: 'Вход пока недоступен.' });
        }
      } catch (error) {
        if (signal.aborted) return;
        setSession({ offline: true, message: 'Нет связи с сервером' });
        if (error instanceof TypeError) {
          retryTimer = window.setTimeout(checkSession, 5000);
        }
      }
    }

    function checkOnPageRestore(event) {
      if (!event.persisted) return;
      setSession({ checking: true });
      checkSession();
    }

    checkSession();
    window.addEventListener('online', checkSession);
    window.addEventListener('offline', checkSession);
    window.addEventListener('pageshow', checkOnPageRestore);
    return () => {
      window.clearTimeout(retryTimer);
      pendingCheck.current?.abort();
      window.removeEventListener('online', checkSession);
      window.removeEventListener('offline', checkSession);
      window.removeEventListener('pageshow', checkOnPageRestore);
    };
  }, []);

  const updateSession = useCallback((username) => {
    pendingCheck.current?.abort();
    setSession({ username });
  }, []);

  if (session.username) {
    return <Dashboard username={session.username} onSignedOut={updateSession} />;
  }

  return (
    <main>
      <AppTitle />
      {session.checking && <p role="status">Проверяю сеанс…</p>}
      {!session.checking && (
        <>
          {session.message && <p role="status">{session.message}</p>}
          <LoginForm offline={session.offline} onSignedIn={updateSession} />
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
