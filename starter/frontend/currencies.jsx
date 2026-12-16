import React from 'react';
import { EditableList, FormActions } from './editable-list.jsx';

const currencies = {
  path: '/api/currencies',
  title: 'Валюты',
  noun: 'валюту',
  label: (currency) => currency.code,
  empty: 'Валют пока нет. Добавьте первую, чтобы выбирать её в кошельках.',
  missing: 'Этой валюты больше нет.',
  conflict: 'Валюта с таким кодом уже есть.',
  inUse: 'Валюта используется. Сначала выберите другую валюту в связанных кошельках.',
  messages: { create: 'Валюта добавлена.', edit: 'Валюта изменена.', delete: 'Валюта удалена.' },
  Summary: ({ item }) => (
    <>
      <span className="wallet-currency">{item.code}</span>
      {item.name && <span className="wallet-name">{item.name}</span>}
    </>
  ),
};

function CurrencyForm({ item, onSave, setError, ...actions }) {
  function saveCurrency(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const code = data.get('code').trim();
    const name = data.get('name').trim();
    if (!/^[A-Za-z]{3}$/.test(code)) {
      setError('Введите три латинские буквы, например UZS.');
      form.elements.code.focus();
      return;
    }
    if (Array.from(name).length > 80) {
      setError('В названии должно быть не больше 80 символов.');
      form.elements.name.focus();
      return;
    }
    onSave({ code: code.toUpperCase(), name });
  }

  return (
    <form className="wallet-form" method="post" onSubmit={saveCurrency} noValidate>
      <h3>{item ? 'Изменить валюту' : 'Новая валюта'}</h3>
      <label>
        Код валюты
        <input
          name="code"
          defaultValue={item?.code}
          placeholder="UZS"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={actions.pending}
          required
          autoFocus
        />
      </label>
      <label>
        Название
        <input name="name" defaultValue={item?.name} placeholder="Необязательно" disabled={actions.pending} />
      </label>
      {item && <p className="form-hint">Новый код появится во всех кошельках с этой валютой.</p>}
      <FormActions {...actions} />
    </form>
  );
}

export function Currencies(props) {
  return (
    <EditableList resource={currencies} {...props}>
      {(form) => <CurrencyForm {...form} />}
    </EditableList>
  );
}
