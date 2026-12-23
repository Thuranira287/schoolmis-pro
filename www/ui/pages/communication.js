import { listStudents } from '../../modules/students.js';
import { showToast } from '../components.js';
import { sanitize } from '../../security/sanitize.js';

function digitsPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0') && d.length >= 9) return '254' + d.slice(1);
  if (d.startsWith('254')) return d;
  return d;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); return true; } catch { return false; }
    finally { ta.remove(); }
  }
}

export async function renderCommunicationPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = `<h2>Communication</h2>
    <p class="hint">Compose a message for parents using guardian contacts on learner records. On desktop, use <strong>Copy</strong> or <strong>WhatsApp Web</strong>. On phones, SMS / WhatsApp apps can open directly. Full bulk SMS gateway can be connected later via the cloud API when configured.</p>`;

  let students = [];
  try {
    const res = await listStudents(user, { pageSize: 2000 });
    students = res.results || [];
  } catch (err) {
    page.appendChild(Object.assign(document.createElement('p'), { className: 'hint', textContent: err.message }));
    return page;
  }

  const withPhone = students.filter(s => (s.guardianPhone || s.guardianContact) && String(s.guardianPhone || s.guardianContact).replace(/\D/g, '').length >= 9);

  const form = document.createElement('form');
  form.className = 'stack-form';
  form.innerHTML = `
    <label class="full-width"><span class="field-label">Recipients</span>
      <select name="mode">
        <option value="all_with_phone">All guardians with phone (${withPhone.length})</option>
        <option value="one">One learner…</option>
      </select></label>
    <label class="full-width" id="one-student-wrap" hidden><span class="field-label">Learner</span>
      <select name="studentId">
        <option value="">Select learner</option>
        ${students.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${sanitize(s.admNo || '')}) — ${sanitize(s.guardianPhone || s.guardianContact || 'no phone')}</option>`).join('')}
      </select></label>
    <label class="full-width"><span class="field-label">Message</span>
      <textarea name="message" rows="5" required maxlength="600"
        placeholder="e.g. Dear parent, Term 3 report cards are ready for collection."></textarea></label>
    <div class="form-actions">
      <button type="button" class="btn-secondary" id="copy-msg">Copy message</button>
      <button type="button" class="btn-secondary" id="copy-phones">Copy phone list</button>
      <button type="button" class="btn-primary" id="send-wa">WhatsApp (first / web)</button>
      <button type="button" class="btn-secondary" id="send-sms">SMS (mobile)</button>
    </div>
    <p class="hint">WhatsApp opens one chat at a time. Copy phone list to paste into broadcast tools if you use them.</p>`;

  const mode = form.querySelector('[name=mode]');
  const oneWrap = form.querySelector('#one-student-wrap');
  mode.onchange = () => { oneWrap.hidden = mode.value !== 'one'; };

  function selectedTargets() {
    if (mode.value === 'one') {
      const id = form.querySelector('[name=studentId]').value;
      const s = students.find(x => x.id === id);
      if (!s) throw new Error('Select a learner');
      const phone = digitsPhone(s.guardianPhone || s.guardianContact);
      if (!phone) throw new Error('This learner has no guardian phone number on file');
      return [{ student: s, phone }];
    }
    if (!withPhone.length) throw new Error('No guardian phone numbers on student records yet');
    return withPhone.map(s => ({ student: s, phone: digitsPhone(s.guardianPhone || s.guardianContact) }));
  }

  form.querySelector('#copy-msg').onclick = async () => {
    const msg = String(new FormData(form).get('message') || '').trim();
    if (!msg) return showToast('Enter a message', 'danger');
    showToast(await copyText(msg) ? 'Message copied' : 'Could not copy', await copyText(msg) ? 'success' : 'danger');
  };
  form.querySelector('#copy-phones').onclick = async () => {
    try {
      const targets = selectedTargets();
      const text = targets.map(t => t.phone).join(', ');
      showToast(await copyText(text) ? `Copied ${targets.length} number(s)` : 'Could not copy', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
  };
  form.querySelector('#send-wa').onclick = () => {
    try {
      const msg = String(new FormData(form).get('message') || '').trim();
      if (!msg) return showToast('Enter a message', 'danger');
      const targets = selectedTargets();
      const first = targets[0];
      window.open(`https://wa.me/${first.phone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
      showToast(targets.length > 1
        ? `Opened WhatsApp for ${first.student.firstName}. ${targets.length - 1} more — send again or use Copy phone list.`
        : 'Opening WhatsApp', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
  };
  form.querySelector('#send-sms').onclick = () => {
    try {
      const msg = String(new FormData(form).get('message') || '').trim();
      if (!msg) return showToast('Enter a message', 'danger');
      const targets = selectedTargets();
      window.location.href = `sms:${targets.map(t => t.phone).join(',')}?body=${encodeURIComponent(msg)}`;
      showToast('Opening SMS (best on a phone)', 'success');
    } catch (err) { showToast(err.message, 'danger'); }
  };

  page.appendChild(form);
  return page;
}
