/*! Copyright (c) 2026 DarkPoesidon. Abraneh: https://github.com/DarkPoesidon/Abraneh. PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// shortcut: English translates what the page shows, so the code keeps one source language.
// A new Persian string must also be added here; tests/i18n.test.cjs fails when one is missing.
(() => {
  const KEY = 'chapar_language';
  let language = 'fa';
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'fa') language = saved;
    // A new device starts in its own language, so nobody has to read Persian to find the switch.
    // Someone already signed in stays in Persian, which is what they have been using.
    else if (!localStorage.getItem('chapar_msg_token')) {
      const device = navigator.languages?.length ? [...navigator.languages] : [navigator.language || ''];
      language = device.some(tag => /^(fa|prs|pes)\b/i.test(tag)) ? 'fa' : 'en';
      localStorage.setItem(KEY, language);
    }
  } catch { /* Private mode keeps the default. */ }
  window.ChaparI18n = { language, set(value) { try { localStorage.setItem(KEY, value); } catch {} location.reload(); } };
  if (language !== 'en') return;

  if (!document.head) return;
  const root = document.documentElement;
  root.lang = 'en';
  root.dir = 'ltr';
  root.classList.add('cp-locale-pending');
  const reveal = () => root.classList.remove('cp-locale-pending');
  const file = document.createElement('script');
  file.src = '/english.js';
  file.async = false;
  file.onload = reveal;
  file.onerror = () => {
    root.lang = 'fa';
    root.dir = 'rtl';
    window.ChaparI18n.language = 'fa';
    reveal();
  };
  setTimeout(reveal, 2000);
  document.head.append(file);
})();
