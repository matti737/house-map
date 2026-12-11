// Small shared UI pieces: toast messages and bottom-sheet forms.

import { parseNum } from './plan/geometry.js';

let toastTimer;
export function toast(msg, { error = false, ms = 3000 } = {}) {
  const el = document.querySelector('#toast');
  el.textContent = msg;
  el.classList.toggle('error', error);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Shows a bottom-sheet form and resolves with { action, values } (action null when dismissed).
// fields: [{ name, label, value, kind: 'text'|'num'|'select'|'range', options, unit, min, max, step }]
// buttons: [{ label, action, kind: 'primary'|'danger'|'' }]
// validate(values) may return an error message to keep the sheet open.
export function formSheet({ title, intro = '', fields = [], buttons, validate }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet';
    const fieldHtml = fields.map((f) => {
      const id = 'f-' + f.name;
      let input;
      if (f.kind === 'select') {
        input = `<select id="${id}" name="${f.name}">${f.options.map(([v, l]) =>
          `<option value="${esc(v)}"${v === f.value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      } else if (f.kind === 'range') {
        input = `<input id="${id}" name="${f.name}" type="range" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.value}">`;
      } else {
        const num = f.kind === 'num';
        input = `<input id="${id}" name="${f.name}" type="text" ${num ? 'inputmode="decimal"' : 'autocomplete="off"'}
          value="${esc(num && typeof f.value === 'number' ? String(Math.round(f.value * 1000) / 1000) : f.value)}">`;
      }
      return `<label class="field" for="${id}"><span>${esc(f.label)}</span>
        <span class="field-input">${input}${f.unit ? `<span class="unit">${esc(f.unit)}</span>` : ''}</span></label>`;
    }).join('');
    dlg.innerHTML = `<form method="dialog" class="sheet-inner">
      <div class="sheet-head"><h2>${esc(title)}</h2>
        <button type="button" class="icon-btn close-btn" aria-label="Close">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      ${intro ? `<p class="muted">${intro}</p>` : ''}
      <div class="fields">${fieldHtml}</div>
      <p class="form-error" hidden></p>
      <div class="actions row">${buttons.map((b) =>
        `<button class="btn ${b.kind || ''}" value="${esc(b.action)}">${esc(b.label)}</button>`).join('')}</div>
    </form>`;
    document.body.append(dlg);

    const form = dlg.querySelector('form');
    const read = () => Object.fromEntries(fields.map((f) => {
      const v = form.elements[f.name].value;
      return [f.name, f.kind === 'num' || f.kind === 'range' ? parseNum(v) : v];
    }));

    let result = { action: null, values: null };
    form.addEventListener('submit', (e) => {
      const action = e.submitter?.value ?? buttons.find((b) => b.kind === 'primary')?.action ?? null;
      const values = read();
      const isDelete = buttons.find((b) => b.action === action)?.kind === 'danger';
      const err = !isDelete && validate ? validate(values, action) : null;
      if (err) {
        e.preventDefault();
        const p = form.querySelector('.form-error');
        p.textContent = err;
        p.hidden = false;
        return;
      }
      result = { action, values };
    });
    dlg.querySelector('.close-btn').addEventListener('click', () => dlg.close());
    // Enter in a text field presses the main button.
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
      e.preventDefault();
      const main = form.querySelector('.actions .btn.primary');
      if (main) form.requestSubmit(main);
    });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
    // Focus the first text field (opens the keyboard on the phone for quick entry).
    const first = form.querySelector('input[type=text]');
    if (first) { first.focus(); first.select(); }
  });
}

export async function confirmSheet(title, text, okLabel = 'Delete') {
  const { action } = await formSheet({
    title, intro: esc(text),
    buttons: [{ label: 'Cancel', action: 'cancel' }, { label: okLabel, action: 'ok', kind: 'danger' }],
  });
  return action === 'ok';
}
