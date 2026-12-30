import { useEffect, useState } from 'react';

const KEY = 'hatmaha.theme';
const media = () => window.matchMedia?.('(prefers-color-scheme: dark)');

function read() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

function apply(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = theme === 'dark' ? '#0e1413' : '#f4f6f6';
}

/** בהיר / כהה / לפי המכשיר. הבחירה נשמרת במכשיר הזה בלבד. */
export function useTheme() {
  const [choice, setChoice] = useState(() => read() ?? 'auto');

  useEffect(() => {
    const query = media();
    const update = () => apply(choice === 'auto' ? (query?.matches ? 'dark' : 'light') : choice);
    update();
    if (choice !== 'auto') return undefined;
    query?.addEventListener('change', update);
    return () => query?.removeEventListener('change', update);
  }, [choice]);

  const set = (next) => {
    try {
      if (next === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch { /* מצב פרטי: הבחירה תישמר עד הרענון */ }
    setChoice(next);
  };
  return [choice, set];
}
