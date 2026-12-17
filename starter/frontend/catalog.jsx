import React, { useState } from 'react';
import { EditableList, FormActions, LoadError, useList } from './editable-list.jsx';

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
  inUse: 'Категория используется. Сначала выберите другую категорию для связанных товаров и услуг.',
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

const categorizedItem = {
  requiresCategory: true,
  label: (item) => `${item.name} (${item.category_name})`,
  Summary: ({ item }) => (
    <div className="catalog-summary">
      <span className="wallet-name">{item.name}</span>
      <span className="catalog-category">{item.category_name}</span>
    </div>
  ),
};

export const products = {
  ...categorizedItem,
  path: '/api/products',
  title: 'Товары',
  noun: 'товар',
  newTitle: 'Новый товар',
  example: 'Например, Молоко',
  empty: 'Товаров пока нет.',
  missing: 'Этого товара больше нет.',
  conflict: 'В этой категории уже есть товар с таким названием.',
  messages: { create: 'Товар добавлен.', edit: 'Товар изменён.', delete: 'Товар удалён.' },
};

export const services = {
  ...categorizedItem,
  path: '/api/services',
  title: 'Услуги',
  noun: 'услугу',
  newTitle: 'Новая услуга',
  example: 'Например, Стрижка',
  empty: 'Услуг пока нет.',
  missing: 'Этой услуги больше нет.',
  conflict: 'В этой категории уже есть услуга с таким названием.',
  messages: { create: 'Услуга добавлена.', edit: 'Услуга изменена.', delete: 'Услуга удалена.' },
};

function CatalogForm({ resource, item, onSave, setError, onSessionExpired, ...actions }) {
  const [title, setTitle] = useState(item?.name ?? '');
  const { items: categories, loadError, reload } = useList(
    resource.requiresCategory ? expenseCategories.path : null, onSessionExpired,
  );

  if (resource.requiresCategory && !categories?.length) {
    return (
      <div className="wallet-form">
        {loadError && <LoadError label="категории расходов" reload={reload} />}
        {!loadError && !categories && <p role="status">Загружаю категории расходов…</p>}
        {categories && (
          <p className="form-hint">
            Сначала добавьте категорию расхода. <a href="#settings/expense-categories">Добавить категорию</a>
          </p>
        )}
        <button className="wallet-secondary" type="button" onClick={actions.onCancel}>Отмена</button>
      </div>
    );
  }

  function handleConflict(detail) {
    if (detail === 'Category unavailable') {
      reload();
      return 'Эта категория больше недоступна. Выберите другую.';
    }
    return resource.conflict;
  }

  function save(event) {
    event.preventDefault();
    const { name: input, category_id: category } = event.currentTarget.elements;
    const name = title.trim();
    if (category && !category.value) {
      setError('Выберите категорию расхода.');
      category.focus();
      return;
    }
    if (!name || Array.from(name).length > 80) {
      setError('Введите название длиной от 1 до 80 символов.');
      input.focus();
      return;
    }
    if (category) {
      onSave({ name, category_id: Number(category.value) }, handleConflict);
    } else {
      onSave({ name });
    }
  }

  return (
    <form className="wallet-form" method="post" onSubmit={save} onChange={() => setError('')} noValidate>
      <h3>{item ? `Изменить ${resource.noun}` : resource.newTitle}</h3>
      {categories && (
        <label>
          Категория расхода
          <select
            name="category_id"
            defaultValue={categories.find(({ id }) => id === item?.category_id)?.id ?? ''}
            required
            disabled={actions.pending}
            autoFocus={!item}
          >
            <option value="" disabled>Выберите категорию</option>
            {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      )}
      <label>
        Название
        <input
          name="name"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={resource.example}
          disabled={actions.pending}
          required
          autoFocus={!categories || !!item}
        />
      </label>
      <FormActions {...actions} />
    </form>
  );
}

export function Catalog({ resource, ...props }) {
  return (
    <EditableList resource={resource} {...props}>
      {(form) => <CatalogForm resource={resource} onSessionExpired={props.onSessionExpired} {...form} />}
    </EditableList>
  );
}
