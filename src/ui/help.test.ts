import { describe, it, expect } from 'vitest';
import { trailHelp } from './help';

const btn = () => {
  const b = document.createElement('button');
  b.className = 'cf-help-btn';
  return b;
};

describe('trailHelp — the `?` is the last word of what it explains', () => {
  it('binds the button to the last word, leaving the text as it reads', () => {
    const h = document.createElement('h2');
    h.textContent = 'Review card — size & position';
    const b = btn();
    trailHelp(h, b);
    const tail = h.querySelector('.cf-help-tail')!;
    expect(tail.textContent).toBe('position');
    expect(tail.lastElementChild).toBe(b);
    expect(h.textContent).toBe('Review card — size & position');
  });

  it('reaches into a descendant — a settings row holds its title in an h5', () => {
    const row = document.createElement('div');
    row.innerHTML = '<h5>Sync automatically</h5>';
    trailHelp(row, btn());
    expect(row.querySelector('h5 > .cf-help-tail')!.textContent).toBe('automatically');
  });

  it('drops trailing space so nothing can break between the word and the `?`', () => {
    const p = document.createElement('p');
    p.textContent = 'Tabs at once  ';
    trailHelp(p, btn());
    expect(p.firstChild!.textContent).toBe('Tabs at ');
    expect(p.querySelector('.cf-help-tail')!.textContent).toBe('once');
  });

  it('takes a one-word anchor whole, and an empty one gets the button alone', () => {
    const one = document.createElement('h2');
    one.textContent = 'Sync';
    trailHelp(one, btn());
    expect(one.querySelector('.cf-help-tail')!.textContent).toBe('Sync');
    const empty = document.createElement('span');
    const b = btn();
    trailHelp(empty, b);
    expect(empty.querySelector('.cf-help-tail')!.firstElementChild).toBe(b);
  });
});
