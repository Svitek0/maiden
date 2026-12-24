import { button, el } from './dom.ts';

/** A question in the middle of the page. The first answer is the main one. Null when it was closed with Escape. */
export function ask<T extends string>(title: string, sentences: readonly string[], answers: readonly (readonly [value: T, label: string])[]): Promise<T | null> {
  const buttons = answers.map(([value, label]) => button(label, () => dialog.close(value)));
  buttons[0].className = 'main';
  const dialog = el(
    'dialog',
    { className: 'dialog', ariaLabel: title },
    el('h2', {}, title),
    ...sentences.map((sentence) => el('p', {}, sentence)),
    el('div', { className: 'dialog-buttons' }, ...buttons),
  );
  document.body.append(dialog);
  return new Promise((resolve) => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(answers.find(([value]) => value === dialog.returnValue)?.[0] ?? null);
    };
    dialog.showModal();
  });
}
