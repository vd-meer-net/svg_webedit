import { h } from './dom.js';

export interface MenuItem {
  label: string;
  key?: string;
  disabled?: boolean;
  separator?: boolean;
  action: () => void;
}

let open: HTMLElement | null = null;

export function closeMenu(): boolean {
  if (!open) return false;
  open.remove();
  open = null;
  return true;
}

export function showMenu(x: number, y: number, items: MenuItem[]): void {
  closeMenu();
  const menu = h('div', { className: 'menu' });
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    const button = h(
      'button',
      {
        type: 'button',
        disabled: !!item.disabled,
        className: item.separator ? 'separator' : '',
        onclick: () => {
          closeMenu();
          item.action();
        },
      },
      h('kbd', {}, item.key ?? ''),
      h('span', {}, item.label),
    );
    button.setAttribute('role', 'menuitem');
    menu.append(button);
  }
  menu.oncontextmenu = (e) => e.preventDefault();
  menu.onkeydown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button:enabled')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % buttons.length)?.focus();
  };
  document.body.append(menu);
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
  open = menu;
  menu.querySelector<HTMLButtonElement>('button:enabled')?.focus();
}

addEventListener('pointerdown', (e) => {
  if (open && !open.contains(e.target as Node)) closeMenu();
}, true);
addEventListener('blur', () => closeMenu());
addEventListener('resize', () => closeMenu());
