import {
  listStaffNotices, createStaffNotice, deleteStaffNotice,
  canPostNotices, markNoticeRead, markAllNoticesRead, isNoticeRead
} from '../../modules/staff-notices.js';
import { showToast } from '../components.js';
import { sanitize } from '../../security/sanitize.js';

export async function renderStaffNoticesPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = `<h2>Staff Notice Board</h2>
    <p class="hint">School-wide notices for all staff. Separate from personal Notes and from system subscription alerts.</p>`;

  const listHost = document.createElement('div');
  listHost.className = 'notice-board-list';

  if (canPostNotices(user)) {
    const form = document.createElement('form');
    form.className = 'stack-form settings-card';
    form.innerHTML = `
      <h3>Post a notice</h3>
      <label class="full-width"><span class="field-label">Title</span>
        <input name="title" required maxlength="120" placeholder="e.g. Staff briefing Friday"></label>
      <label class="full-width"><span class="field-label">Message</span>
        <textarea name="body" rows="4" required maxlength="2000" placeholder="Write the notice for all staff…"></textarea></label>
      <label><span class="field-label">Priority</span>
        <select name="priority">
          <option value="normal">Normal</option>
          <option value="important">Important</option>
          <option value="urgent">Urgent</option>
        </select></label>
      <div class="form-actions"><button type="submit" class="btn-primary">Post to notice board</button></div>`;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await createStaffNotice(user, {
          title: fd.get('title'),
          body: fd.get('body'),
          priority: fd.get('priority')
        });
        form.reset();
        showToast('Notice posted', 'success');
        await refresh();
        window.dispatchEvent(new CustomEvent('smp:notices-changed'));
      } catch (err) { showToast(err.message, 'danger'); }
    };
    page.appendChild(form);
  }

  const tools = document.createElement('div');
  tools.className = 'form-actions';
  tools.style.margin = '0.75rem 0';
  const markAll = document.createElement('button');
  markAll.type = 'button';
  markAll.className = 'btn-secondary';
  markAll.textContent = 'Mark all as read';
  markAll.onclick = async () => {
    const notices = await listStaffNotices(user);
    markAllNoticesRead(user, notices);
    showToast('All notices marked read', 'success');
    await refresh();
    window.dispatchEvent(new CustomEvent('smp:notices-changed'));
  };
  tools.appendChild(markAll);
  page.appendChild(tools);
  page.appendChild(listHost);

  async function refresh() {
    listHost.innerHTML = '<p class="loading">Loading…</p>';
    const notices = await listStaffNotices(user).catch(err => {
      listHost.innerHTML = `<p class="hint">${sanitize(err.message)}</p>`;
      return [];
    });
    if (!notices.length) {
      listHost.innerHTML = '<p class="hint">No staff notices yet.</p>';
      return;
    }
    listHost.innerHTML = '';
    notices.forEach(n => {
      const unread = !isNoticeRead(user, n.id);
      const card = document.createElement('article');
      card.className = `notice-board-card priority-${n.priority || 'normal'}${unread ? ' unread' : ''}`;
      card.innerHTML = `
        <header>
          <strong>${sanitize(n.title)}</strong>
          <span class="notice-meta">${sanitize(n.priority || 'normal')} · ${sanitize(n.authorName || '')} · ${n.createdAt ? new Date(n.createdAt).toLocaleString() : ''}</span>
        </header>
        <p>${sanitize(n.body).replace(/\n/g, '<br>')}</p>`;
      const actions = document.createElement('div');
      actions.className = 'form-actions';
      if (unread) {
        const readBtn = document.createElement('button');
        readBtn.type = 'button';
        readBtn.className = 'btn-secondary';
        readBtn.textContent = 'Mark read';
        readBtn.onclick = () => {
          markNoticeRead(user, n.id);
          window.dispatchEvent(new CustomEvent('smp:notices-changed'));
          refresh();
        };
        actions.appendChild(readBtn);
      }
      if (canPostNotices(user)) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn-secondary';
        del.textContent = 'Delete';
        del.onclick = async () => {
          if (!confirm('Delete this notice?')) return;
          try {
            await deleteStaffNotice(user, n.id);
            showToast('Notice deleted', 'success');
            window.dispatchEvent(new CustomEvent('smp:notices-changed'));
            await refresh();
          } catch (err) { showToast(err.message, 'danger'); }
        };
        actions.appendChild(del);
      }
      card.appendChild(actions);
      // Opening the board marks individual when expanded
      card.addEventListener('click', (e) => {
        if (e.target.tagName === 'BUTTON') return;
        if (unread) {
          markNoticeRead(user, n.id);
          window.dispatchEvent(new CustomEvent('smp:notices-changed'));
          card.classList.remove('unread');
        }
      }, { once: true });
      listHost.appendChild(card);
    });
  }

  await refresh();
  return page;
}
