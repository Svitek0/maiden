/** Creates an element, sets its properties and fills it. Text is always added as text, never as HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, properties);
  element.append(...children);
  return element;
}

export const button = (label: string, onclick: () => void, title = ''): HTMLButtonElement =>
  el('button', { type: 'button', onclick, title }, label);

export function select<T extends string>(
  options: readonly (readonly [value: T, label: string])[],
  onChange: (value: T) => void,
): HTMLSelectElement {
  const list = el('select', {}, ...options.map(([value, label]) => el('option', { value }, label)));
  list.onchange = () => {
    const chosen = options.find(([value]) => value === list.value);
    if (chosen) onChange(chosen[0]);
  };
  return list;
}
