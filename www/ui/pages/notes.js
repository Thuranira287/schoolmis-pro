import { showToast } from '../components.js';
import { sanitize } from '../../security/sanitize.js';

function storageKey(user) {
  return `smp_notes_${user.schoolId || 'platform'}_${user.id || 'anon'}`;
}

function loadNotes(user) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(user)) || '[]');
  } catch { return []; }
}

function saveNotes(user, notes) {
  localStorage.setItem(storageKey(user), JSON.stringify(notes));
}

export async function renderNotesPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Notes</h2><p class="hint">Private notes on this device for reminders, meetings, and follow-ups. Not synced to the cloud.</p>';

  const list = document.createElement('div');
  list.className = 'notes-list';

  const form = document.createElement('form');
  form.className = 'stack-form';
  form.innerHTML = `
    <label class="full-width"><span class="field-label">Title</span>
      <input name="title" required maxlength="120" placeholder="e.g. PTA meeting"></label>
    <label class="full-width"><span class="field-label">Note</span>
      <textarea name="body" rows="4" required placeholder="Write your note…"></textarea></label>
    <div class="form-actions">
      <button type="submit" class="btn-primary">Save note</button>
    </div>`;

  const renderList = () => {
    list.innerHTML = '';
    const notes = loadNotes(user);
    if (!notes.length) {
      list.innerHTML = '<p class="hint">No notes yet.</p>';
      return;
    }
    notes.slice().reverse().forEach((n, idxFromEnd) => {
      const i = notes.length - 1 - idxFromEnd;
      const card = document.createElement('article');
      card.className = 'note-card';
      card.innerHTML = `
        <header><strong>${sanitize(n.title)}</strong>
          <span class="hint">${new Date(n.at).toLocaleString()}</span></header>
        <p>${sanitize(n.body).replace(/\n/g, '<br>')}</p>`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-secondary';
      del.textContent = 'Delete';
      del.onclick = () => {
        const next = loadNotes(user);
        next.splice(i, 1);
        saveNotes(user, next);
        renderList();
        showToast('Note deleted', 'success');
      };
      card.appendChild(del);
      list.appendChild(card);
    });
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const notes = loadNotes(user);
    notes.push({
      title: String(fd.get('title') || '').trim(),
      body: String(fd.get('body') || '').trim(),
      at: Date.now()
    });
    saveNotes(user, notes);
    form.reset();
    renderList();
    showToast('Note saved', 'success');
  };

  page.append(form, list);
  renderList();
  return page;
}
