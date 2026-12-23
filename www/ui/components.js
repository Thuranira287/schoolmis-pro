import { safeText } from '../security/sanitize.js';

export function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.style.cssText = 'position:fixed;bottom:16px;right:16px;display:flex;flex-direction:column;gap:8px;z-index:1000';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  safeText(toast, message);
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}
if (typeof window !== 'undefined') window.showToast = showToast;

export function openModal({ title, bodyEl, onClose }) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const modal = document.createElement('div');
  modal.className = 'modal';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const titleEl = document.createElement('h3');
  safeText(titleEl, title);
  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.onclick = () => { overlay.remove(); onClose?.(); };
  header.append(titleEl, closeBtn);

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.appendChild(bodyEl);

  modal.append(header, body);
  overlay.appendChild(modal);
  overlay.onclick = (e) => { if (e.target === overlay) closeBtn.click(); };
  document.body.appendChild(overlay);
  return overlay;
}

const BADGE_COLORS = { EE: 'badge-ee', ME: 'badge-me', AE: 'badge-ae', BE: 'badge-be' };
export function gradeBadge(code) {
  const span = document.createElement('span');
  span.className = `badge ${BADGE_COLORS[code] || ''}`;
  safeText(span, code);
  return span;
}

// TABLE
export function renderTable(columns, rows) {
  const table = document.createElement('table');
  table.className = 'data-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  columns.forEach(col => {
    const th = document.createElement('th');
    safeText(th, col.label);
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);

  const tbody = document.createElement('tbody');
  rows.forEach(row => {
    const tr = document.createElement('tr');
    columns.forEach(col => {
      const td = document.createElement('td');
      if (col.render) {
        const rendered = col.render(row);
        if (rendered instanceof Node) td.appendChild(rendered);
        else safeText(td, String(rendered));
      } else {
        safeText(td, String(row[col.key] ?? ''));
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });

  table.append(thead, tbody);
  return table;
}

//  STAT CARD
export function statCard(label, value, accent = 'primary') {
  const card = document.createElement('div');
  card.className = `stat-card stat-${accent}`;
  const valueEl = document.createElement('div');
  valueEl.className = 'stat-value';
  safeText(valueEl, String(value));
  const labelEl = document.createElement('div');
  labelEl.className = 'stat-label';
  safeText(labelEl, label);
  card.append(valueEl, labelEl);
  return card;
}

export function promptForPassword(message) {
  return new Promise((resolve) => {
    const body = document.createElement('div');
    const msg = document.createElement('p');
    msg.textContent = message;
    const input = document.createElement('input');
    input.type = 'password';
    input.placeholder = 'Confirm your password';
    input.style.width = '100%';
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = 'Confirm';
    confirmBtn.style.marginTop = '0.5rem';
    body.append(msg, input, confirmBtn);

    let resolved = false;
    const overlay = openModal({
      title: 'Confirm Password',
      bodyEl: body,
      onClose: () => { if (!resolved) resolve(null); }
    });
    confirmBtn.onclick = () => { resolved = true; overlay.remove(); resolve(input.value); };
  });
}
