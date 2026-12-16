import React, { useEffect, useRef, useState } from 'react';

const walletsPath = '/api/wallets';

function WalletForm({ wallet, pending, error, onSave, onCancel }) {
  return (
    <form className="wallet-form" method="post" onSubmit={onSave} noValidate>
      <h3>{wallet ? 'Изменить кошелёк' : 'Новый кошелёк'}</h3>
      <label>
        Название
        <input name="name" defaultValue={wallet?.name} disabled={pending} required autoFocus />
      </label>
      <label>
        Валюта
        <input
          name="currency"
          placeholder="UZS"
          defaultValue={wallet?.currency}
          autoCapitalize="characters"
          spellCheck={false}
          disabled={pending}
          required
        />
      </label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="wallet-actions">
        <button type="submit" disabled={pending}>{pending ? 'Сохраняю…' : 'Сохранить'}</button>
        <button className="wallet-secondary" type="button" onClick={onCancel} disabled={pending}>Отмена</button>
      </div>
    </form>
  );
}

export function Wallets({ requestHeaders, onSessionExpired }) {
  const [wallets, setWallets] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [action, setAction] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const activeMutation = useRef(null);
  const actionTrigger = useRef(null);
  const addButton = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function loadWallets() {
      try {
        const response = await fetch(walletsPath, { cache: 'no-store', signal });
        if (signal.aborted) return;
        if (response.status === 401) {
          onSessionExpired();
          return;
        }
        if (!response.ok) throw new Error('Could not load wallets');
        const savedWallets = await response.json();
        if (!Array.isArray(savedWallets)) throw new Error('Expected a wallet list');
        if (!signal.aborted) setWallets(savedWallets);
      } catch {
        if (!signal.aborted) setLoadError(true);
      }
    }

    loadWallets();
    return () => controller.abort();
  }, [loadAttempt, onSessionExpired]);

  useEffect(() => () => activeMutation.current?.abort(), []);

  function startAction(event, type, wallet) {
    actionTrigger.current = event.currentTarget;
    setError('');
    setMessage('');
    setAction({ type, wallet });
  }

  function closeAction() {
    const trigger = actionTrigger.current;
    setAction(null);
    setError('');
    window.requestAnimationFrame(() => {
      (trigger?.isConnected ? trigger : addButton.current)?.focus();
    });
  }

  async function changeWallet(method, wallet, data) {
    if (activeMutation.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    const path = wallet ? `${walletsPath}/${wallet.id}` : walletsPath;
    const deleting = method === 'DELETE';
    activeMutation.current = controller;
    setPending(true);
    setError('');

    try {
      const response = await fetch(path, {
        method,
        cache: 'no-store',
        signal,
        headers: data ? { ...requestHeaders, 'Content-Type': 'application/json' } : requestHeaders,
        body: data ? JSON.stringify(data) : undefined,
      });
      if (signal.aborted) return;
      if (response.status === 401) {
        onSessionExpired();
        return;
      }
      if (wallet && response.status === 404) {
        setWallets((current) => current.filter(({ id }) => id !== wallet.id));
        setMessage('Этого кошелька больше нет.');
        closeAction();
        return;
      }
      if (!response.ok) throw new Error('Could not change wallet');

      if (deleting) {
        setWallets((current) => current.filter(({ id }) => id !== wallet.id));
        setMessage('Кошелёк удалён.');
      } else {
        const saved = await response.json();
        if (signal.aborted) return;
        setWallets((current) => wallet
          ? current.map((item) => item.id === wallet.id ? saved : item)
          : [...current, saved]);
        setMessage(wallet ? 'Кошелёк изменён.' : 'Кошелёк добавлен.');
      }
      closeAction();
    } catch {
      if (!signal.aborted) {
        setError(deleting ? 'Не удалось удалить кошелёк. Попробуйте ещё раз.' : 'Не удалось сохранить кошелёк. Попробуйте ещё раз.');
      }
    } finally {
      activeMutation.current = null;
      if (!signal.aborted) setPending(false);
    }
  }

  function saveWallet(event) {
    event.preventDefault();
    if (activeMutation.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = data.get('name').trim();
    const currency = data.get('currency').trim();

    if (name.length === 0 || Array.from(name).length > 80) {
      setError('Введите название длиной до 80 символов.');
      form.elements.name.focus();
      return;
    }
    if (!/^[A-Za-z]{3}$/.test(currency)) {
      setError('Введите три латинские буквы для валюты, например UZS.');
      form.elements.currency.focus();
      return;
    }

    const wallet = action.wallet;
    changeWallet(wallet ? 'PUT' : 'POST', wallet, { name, currency: currency.toUpperCase() });
  }

  return (
    <section className="wallets" aria-labelledby="wallets-heading">
      <header className="wallets-header">
        <h2 id="wallets-heading">Кошельки</h2>
        {wallets !== null && (
          <button ref={addButton} type="button" onClick={(event) => startAction(event, 'create')} disabled={action !== null}>
            Добавить кошелёк
          </button>
        )}
      </header>

      {wallets === null && !loadError && <p role="status">Загружаю кошельки…</p>}
      {loadError && (
        <div className="wallets-load-error">
          <p className="auth-error" role="alert">Не удалось загрузить кошельки.</p>
          <button className="wallet-secondary" type="button" onClick={() => {
            setLoadError(false);
            setLoadAttempt((attempt) => attempt + 1);
          }}>Повторить</button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {action?.type === 'create' && (
        <WalletForm pending={pending} error={error} onSave={saveWallet} onCancel={closeAction} />
      )}
      {wallets?.length === 0 && !action && <p className="wallets-empty">Кошельков пока нет.</p>}
      {!!wallets?.length && (
        <ul className="wallet-list">
          {wallets.map((wallet) => (
            <li key={wallet.id} className="wallet-item">
              <div className="wallet-summary">
                <span className="wallet-name">{wallet.name}</span>
                <span className="wallet-currency">{wallet.currency}</span>
              </div>
              <div className="wallet-actions">
                <button
                  className="wallet-secondary"
                  type="button"
                  aria-label={`Изменить кошелёк «${wallet.name}»`}
                  onClick={(event) => startAction(event, 'edit', wallet)}
                  disabled={action !== null}
                >
                  Изменить
                </button>
                <button
                  className="wallet-secondary"
                  type="button"
                  aria-label={`Удалить кошелёк «${wallet.name}»`}
                  onClick={(event) => startAction(event, 'delete', wallet)}
                  disabled={action !== null}
                >
                  Удалить
                </button>
              </div>
              {action?.wallet?.id === wallet.id && action.type === 'edit' && (
                <WalletForm wallet={wallet} pending={pending} error={error} onSave={saveWallet} onCancel={closeAction} />
              )}
              {action?.wallet?.id === wallet.id && action.type === 'delete' && (
                <div className="wallet-confirm" role="group" aria-label="Подтверждение удаления">
                  <p>Удалить кошелёк «{wallet.name}»?</p>
                  {error && <p className="auth-error" role="alert">{error}</p>}
                  <div className="wallet-actions">
                    <button className="wallet-secondary" type="button" onClick={closeAction} disabled={pending} autoFocus>Отмена</button>
                    <button className="wallet-danger" type="button" onClick={() => changeWallet('DELETE', wallet)} disabled={pending}>
                      {pending ? 'Удаляю…' : 'Удалить кошелёк'}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
