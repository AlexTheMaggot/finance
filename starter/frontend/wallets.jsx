import React from 'react';
import { EditableList, FormActions, LoadError, useList } from './editable-list.jsx';

const wallets = {
  path: '/api/wallets',
  title: 'Кошельки',
  noun: 'кошелёк',
  label: (wallet) => wallet.name,
  empty: 'Кошельков пока нет.',
  missing: 'Этого кошелька больше нет.',
  conflict: 'Список валют изменился. Откройте форму заново и выберите валюту.',
  messages: { create: 'Кошелёк добавлен.', edit: 'Кошелёк изменён.', delete: 'Кошелёк удалён.' },
  Summary: ({ item }) => (
    <>
      <span className="wallet-name">{item.name}</span>
      <span className="wallet-currency">{item.currency}</span>
    </>
  ),
};

function WalletForm({ item: wallet, selectCurrency, onSessionExpired, onSave, setError, ...actions }) {
  const { items: currencies, loadError, reload } = useList(selectCurrency ? '/api/currencies' : null, onSessionExpired);

  if (selectCurrency && !currencies?.length) {
    return (
      <div className="wallet-form">
        {loadError && <LoadError label="валюты" reload={reload} />}
        {!loadError && !currencies && <p role="status">Загружаю валюты…</p>}
        {currencies && (
          <p className="form-hint">Для кошелька нужна валюта. <a href="#settings/currencies">Добавить валюту</a></p>
        )}
        <button className="wallet-secondary" type="button" onClick={actions.onCancel}>Отмена</button>
      </div>
    );
  }

  function saveWallet(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = data.get('name').trim();
    const currency = data.get('currency')?.trim();

    if (name.length === 0 || Array.from(name).length > 80) {
      setError('Введите название длиной до 80 символов.');
      form.elements.name.focus();
      return;
    }
    if (selectCurrency) {
      const selected = currencies?.find(({ code }) => code === currency);
      if (!selected) {
        setError('Выберите валюту.');
        form.elements.currency?.focus();
        return;
      }
      onSave({ name, currency, currency_id: selected.id });
      return;
    }
    if (!/^[A-Za-z]{3}$/.test(currency)) {
      setError('Введите три латинские буквы для валюты, например UZS.');
      form.elements.currency.focus();
      return;
    }
    onSave({ name, currency: currency.toUpperCase() });
  }

  return (
    <form className="wallet-form" method="post" onSubmit={saveWallet} noValidate>
      <h3>{wallet ? 'Изменить кошелёк' : 'Новый кошелёк'}</h3>
      <label>
        Название
        <input name="name" defaultValue={wallet?.name} disabled={actions.pending} required autoFocus />
      </label>
      {!selectCurrency && (
        <label>
          Валюта
          <input
            name="currency"
            placeholder="UZS"
            defaultValue={wallet?.currency}
            autoCapitalize="characters"
            spellCheck={false}
            disabled={actions.pending}
            required
          />
        </label>
      )}
      {selectCurrency && (
        <label>
          Валюта
          <select
            name="currency"
            defaultValue={currencies.find(({ code }) => code === wallet?.currency)?.code ?? ''}
            disabled={actions.pending}
            required
          >
            <option value="" disabled>Выберите валюту</option>
            {currencies.map(({ id, code, name }) => (
              <option key={id} value={code}>{name ? `${code} — ${name}` : code}</option>
            ))}
          </select>
        </label>
      )}
      <FormActions {...actions} />
    </form>
  );
}

export function Wallets({ selectCurrency = false, ...props }) {
  return (
    <EditableList resource={wallets} {...props}>
      {(form) => <WalletForm {...form} selectCurrency={selectCurrency} onSessionExpired={props.onSessionExpired} />}
    </EditableList>
  );
}
