import React, { useEffect, useRef, useState } from 'react';

export function useList(path, onSessionExpired) {
  const [items, setItems] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      try {
        const response = await fetch(path, { cache: 'no-store', signal });
        if (signal.aborted) return;
        if (response.status === 401) {
          onSessionExpired();
          return;
        }
        if (!response.ok) throw new Error('Could not load list');
        const result = await response.json();
        if (!Array.isArray(result)) throw new Error('Expected a list');
        if (!signal.aborted) setItems(result);
      } catch {
        if (!signal.aborted) setLoadError(true);
      }
    }

    load();
    return () => controller.abort();
  }, [path, attempt, onSessionExpired]);

  function reload() {
    setLoadError(false);
    setItems(null);
    setAttempt((current) => current + 1);
  }

  return { items, setItems, loadError, reload };
}

export function LoadError({ label, reload }) {
  return (
    <div className="wallets-load-error">
      <p className="auth-error" role="alert">Не удалось загрузить {label}.</p>
      <button className="wallet-secondary" type="button" onClick={reload}>Повторить</button>
    </div>
  );
}

export function FormActions({ pending, error, onCancel }) {
  return (
    <>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="wallet-actions">
        <button type="submit" disabled={pending}>{pending ? 'Сохраняю…' : 'Сохранить'}</button>
        <button className="wallet-secondary" type="button" onClick={onCancel} disabled={pending}>Отмена</button>
      </div>
    </>
  );
}

export function EditableList({ resource, requestHeaders, onSessionExpired, children }) {
  const { path, title, noun, label, Summary } = resource;
  const { items, setItems, loadError, reload } = useList(path, onSessionExpired);
  const [action, setAction] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const activeMutation = useRef(null);
  const actionTrigger = useRef(null);
  const addButton = useRef(null);

  useEffect(() => () => activeMutation.current?.abort(), []);

  function startAction(event, type, item) {
    actionTrigger.current = event.currentTarget;
    setError('');
    setMessage('');
    setAction({ type, item });
  }

  function closeAction() {
    const trigger = actionTrigger.current;
    setAction(null);
    setError('');
    window.requestAnimationFrame(() => {
      (trigger?.isConnected ? trigger : addButton.current)?.focus();
    });
  }

  async function submit(data, onConflict) {
    if (activeMutation.current) return;
    const { item, type } = action;
    const method = { create: 'POST', edit: 'PUT', delete: 'DELETE' }[type];
    const controller = new AbortController();
    const { signal } = controller;
    activeMutation.current = controller;
    setPending(true);
    setError('');

    try {
      const response = await fetch(item ? `${path}/${item.id}` : path, {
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
      if (response.status === 409) {
        if (onConflict) {
          const { detail } = await response.json();
          if (!signal.aborted) setError(onConflict(detail));
        } else {
          setError(type === 'delete' ? resource.inUse : resource.conflict);
        }
        return;
      }
      if (item && response.status === 404) {
        setItems((current) => current.filter(({ id }) => id !== item.id));
        setMessage(resource.missing);
        closeAction();
        return;
      }
      if (!response.ok) throw new Error('Could not save changes');

      if (type === 'delete') {
        setItems((current) => current.filter(({ id }) => id !== item.id));
      } else {
        const saved = await response.json();
        if (signal.aborted) return;
        setItems((current) => item
          ? current.map((row) => row.id === item.id ? saved : row)
          : [...current, saved]);
      }
      setMessage(resource.messages[type]);
      closeAction();
    } catch {
      if (!signal.aborted) {
        const verb = type === 'delete' ? 'удалить' : 'сохранить';
        setError(`Не удалось ${verb} ${noun}. Попробуйте ещё раз.`);
      }
    } finally {
      activeMutation.current = null;
      if (!signal.aborted) setPending(false);
    }
  }

  function form() {
    return children({ item: action.item, pending, error, setError, onSave: submit, onCancel: closeAction });
  }

  return (
    <section className="wallets" aria-labelledby="wallets-heading">
      <header className="wallets-header">
        <h2 id="wallets-heading">{title}</h2>
        {items !== null && (
          <button ref={addButton} type="button" onClick={(event) => startAction(event, 'create')} disabled={action !== null}>
            Добавить {noun}
          </button>
        )}
      </header>
      {items === null && !loadError && <p role="status">Загружаю {title.toLowerCase()}…</p>}
      {loadError && <LoadError label={title.toLowerCase()} reload={reload} />}
      {message && <p role="status">{message}</p>}
      {action?.type === 'create' && form()}
      {items?.length === 0 && !action && <p className="wallets-empty">{resource.empty}</p>}
      {!!items?.length && (
        <ul className="wallet-list">
          {items.map((item) => (
            <li key={item.id} className="wallet-item">
              <div className="wallet-summary"><Summary item={item} /></div>
              <div className="wallet-actions">
                <button
                  className="wallet-secondary"
                  type="button"
                  aria-label={`Изменить ${noun} «${label(item)}»`}
                  onClick={(event) => startAction(event, 'edit', item)}
                  disabled={action !== null}
                >
                  Изменить
                </button>
                <button
                  className="wallet-secondary"
                  type="button"
                  aria-label={`Удалить ${noun} «${label(item)}»`}
                  onClick={(event) => startAction(event, 'delete', item)}
                  disabled={action !== null}
                >
                  Удалить
                </button>
              </div>
              {action?.item?.id === item.id && action.type === 'edit' && form()}
              {action?.item?.id === item.id && action.type === 'delete' && (
                <div className="wallet-confirm" role="group" aria-label="Подтверждение удаления">
                  <p>Удалить {noun} «{label(item)}»?</p>
                  {error && <p className="auth-error" role="alert">{error}</p>}
                  <div className="wallet-actions">
                    <button className="wallet-secondary" type="button" onClick={closeAction} disabled={pending} autoFocus>Отмена</button>
                    <button className="wallet-danger" type="button" onClick={() => submit()} disabled={pending}>
                      {pending ? 'Удаляю…' : `Удалить ${noun}`}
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
