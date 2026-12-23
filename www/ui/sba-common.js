import { openModal, showToast } from './components.js';

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'class') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function note(text, kind = 'info') {
  return el('p', { class: `sba-note sba-note-${kind}`, role: kind === 'blocking' ? 'alert' : 'status', text });
}

export function fail(error) {
  showToast(error?.message || 'Something went wrong. Nothing was changed.', 'danger');
}

export function pct(value) {
  return value === null || value === undefined ? '—' : `${Math.round(value * 10) / 10}%`;
}

export function pctRate(rate) {
  return rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)}%`;
}

export function dateText(iso) {
  return iso ? new Date(iso).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export function button(label, onClick, { quiet = false, disabled = false } = {}) {
  return el('button', { type: 'button', class: quiet ? 'sba-quiet' : undefined, disabled, text: label, onclick: onClick });
}

export function field(labelText, control, hint) {
  return el('label', { class: 'sba-field' },
    el('span', { text: labelText }),
    control,
    hint ? el('small', { class: 'hint', text: hint }) : null);
}

export function selectOf(options, selected = '') {
  const select = el('select');
  for (const option of options) {
    const [value, label] = Array.isArray(option) ? option : [option, option];
    const node = el('option', { value, text: label });
    if (String(value) === String(selected)) node.selected = true;
    select.append(node);
  }
  return select;
}

export function downloadText(filename, text, mimeType = 'text/csv;charset=utf-8;') {
  if (window.electronAPI?.isElectron) {
    return window.electronAPI.saveFile(new TextEncoder().encode(text), filename, [{ name: 'CSV Files', extensions: ['csv'] }]);
  }
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link = el('a', { href: url, download: filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return Promise.resolve();
}

// Asks for a password and/or a reason before a sensitive step. Resolves with
// { password, reason } when confirmed, or null when cancelled.
export function askConfirmation({ message, password = false, reason = false, actionLabel = 'Confirm' }) {
  return new Promise((resolve) => {
    let settled = false;
    let overlay;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      overlay?.remove();
      resolve(value);
    };
    const passwordInput = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Your password', placeholder: 'Your password' });
    const reasonInput = el('textarea', { rows: '3', 'aria-label': 'Reason', placeholder: 'Reason, at least 5 characters' });
    const submit = el('button', { type: 'button', text: actionLabel });
    submit.onclick = () => finish({ password: passwordInput.value, reason: reasonInput.value.trim() });
    const cancel = button('Cancel', () => finish(null), { quiet: true });
    const body = el('div', { class: 'sba-confirm' },
      el('p', { text: message }),
      reason ? reasonInput : null,
      password ? passwordInput : null,
      el('div', { class: 'sba-actions' }, submit, cancel));
    overlay = openModal({ title: 'Please confirm', bodyEl: body, onClose: () => finish(null) });
    (password ? passwordInput : reasonInput).focus?.();
  });
}
