import React from 'react';
import { EditableList, FormActions } from './editable-list.jsx';

const namedItem = {
  label: (item) => item.name,
  Summary: ({ item }) => <span className="wallet-name">{item.name}</span>,
};

export const expenseCategories = {
  ...namedItem,
  path: '/api/expense-categories',
  title: 'Категории расходов',
  noun: 'категорию',
  newTitle: 'Новая категория',
  example: 'Например, Продукты',
  empty: 'Категорий расходов пока нет.',
  missing: 'Этой категории больше нет.',
  conflict: 'Категория с таким названием уже есть.',
  messages: { create: 'Категория добавлена.', edit: 'Категория изменена.', delete: 'Категория удалена.' },
};

export const incomeSources = {
  ...namedItem,
  path: '/api/income-sources',
  title: 'Источники доходов',
  noun: 'источник',
  newTitle: 'Новый источник дохода',
  example: 'Например, Зарплата',
  empty: 'Источников доходов пока нет.',
  missing: 'Этого источника больше нет.',
  conflict: 'Источник с таким названием уже есть.',
  messages: { create: 'Источник добавлен.', edit: 'Источник изменён.', delete: 'Источник удалён.' },
};

function NameForm({ resource, item, onSave, setError, ...actions }) {
  function save(event) {
    event.preventDefault();
    const input = event.currentTarget.elements.name;
    const name = input.value.trim();
    if (!name || Array.from(name).length > 80) {
      setError('Введите название длиной от 1 до 80 символов.');
      input.focus();
      return;
    }
    onSave({ name });
  }

  return (
    <form className="wallet-form" method="post" onSubmit={save} noValidate>
      <h3>{item ? `Изменить ${resource.noun}` : resource.newTitle}</h3>
      <label>
        Название
        <input
          name="name"
          defaultValue={item?.name}
          placeholder={resource.example}
          disabled={actions.pending}
          required
          autoFocus
        />
      </label>
      <FormActions {...actions} />
    </form>
  );
}

export function Catalog({ resource, ...props }) {
  return (
    <EditableList resource={resource} {...props}>
      {(form) => <NameForm resource={resource} {...form} />}
    </EditableList>
  );
}
