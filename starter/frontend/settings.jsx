import React from 'react';
import { Catalog, expenseCategories, incomeSources, products, services } from './catalog.jsx';
import { Currencies } from './currencies.jsx';
import { Wallets } from './wallets.jsx';

const sections = {
  'settings/wallets': {
    title: 'Кошельки',
    icon: (
      <>
        <path d="M19 8V5a1 1 0 0 0-1.2-1L5 6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H3" />
        <path d="M21 12h-4a2 2 0 1 0 0 4h4" />
      </>
    ),
    Page: (props) => <Wallets selectCurrency {...props} />,
  },
  'settings/currencies': {
    title: 'Валюты',
    icon: (
      <>
        <circle cx="12" cy="12" r="9.5" />
        <path d="M15 8H11a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v2m0 8v2" />
      </>
    ),
    Page: Currencies,
  },
  'settings/expense-categories': {
    title: expenseCategories.title,
    icon: (
      <>
        <path d="M3 5a2 2 0 0 1 2-2h7l9 9a2 2 0 0 1 0 2.8L14.8 21a2 2 0 0 1-2.8 0l-9-9z" />
        <circle cx="8" cy="8" r="1.5" />
      </>
    ),
    Page: (props) => <Catalog resource={expenseCategories} {...props} />,
  },
  'settings/income-sources': {
    title: incomeSources.title,
    icon: (
      <>
        <rect x="2" y="5" width="20" height="14" rx="2.5" />
        <circle cx="12" cy="12" r="3" />
        <path d="M6 11v2m12-2v2" />
      </>
    ),
    Page: (props) => <Catalog resource={incomeSources} {...props} />,
  },
  'settings/products': {
    title: products.title,
    icon: (
      <>
        <path d="M5 7h14l1.5 12a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
        <path d="M9 10V6a3 3 0 0 1 6 0v4" />
      </>
    ),
    Page: (props) => <Catalog resource={products} {...props} />,
  },
  'settings/services': {
    title: services.title,
    icon: (
      <>
        <path d="M21 8a6 6 0 0 1-8 5.7l-7 7a2.1 2.1 0 0 1-3-3l7-7A6 6 0 0 1 17 3l-4 4 4 4 4-4z" />
      </>
    ),
    Page: (props) => <Catalog resource={services} {...props} />,
  },
};

export function isSettingsPage(page) {
  return page === 'settings' || Object.hasOwn(sections, page);
}

function Chevron() {
  return (
    <svg className="chevron" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function SettingsMenu() {
  return (
    <>
      <h1>Настройки</h1>
      <nav className="settings-menu" aria-label="Разделы настроек">
        {Object.entries(sections).map(([page, { title, icon }]) => (
          <a key={page} href={`#${page}`}>
            <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>
            {title}
            <Chevron />
          </a>
        ))}
      </nav>
    </>
  );
}

export function Settings({ page, ...props }) {
  const Page = sections[page]?.Page;
  return (
    <div className="settings">
      {Page ? (
        <>
          <a className="settings-back" href="#settings">
            <Chevron />
            Настройки
          </a>
          <Page {...props} />
        </>
      ) : (
        <SettingsMenu />
      )}
    </div>
  );
}
