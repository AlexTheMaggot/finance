import React from 'react';
import { Currencies } from './currencies.jsx';
import { Wallets } from './wallets.jsx';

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
        <a href="#settings/wallets">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19 8V5a1 1 0 0 0-1.2-1L5 6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H3" />
            <path d="M21 12h-4a2 2 0 1 0 0 4h4" />
          </svg>
          Кошельки
          <Chevron />
        </a>
        <a href="#settings/currencies">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M15 8H11a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v2m0 8v2" />
          </svg>
          Валюты
          <Chevron />
        </a>
      </nav>
    </>
  );
}

export function Settings({ page, ...props }) {
  const atMenu = page === 'settings';
  return (
    <div className="settings">
      <a className="settings-back" href={atMenu ? '#home' : '#settings'}>
        <Chevron />
        {atMenu ? 'Главная' : 'Настройки'}
      </a>
      {atMenu && <SettingsMenu />}
      {page === 'settings/wallets' && <Wallets selectCurrency {...props} />}
      {page === 'settings/currencies' && <Currencies {...props} />}
    </div>
  );
}
