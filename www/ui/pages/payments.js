import { listStudents } from '../../modules/students.js';
import { recordPayment, getPaymentsForSchool, updatePayment } from '../../modules/payments.js';
import { hasPermission } from '../../core/rbac.js';
import { showToast, renderTable, openModal } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';
import { addStudentFilters } from '../filter-utils.js';
import { listSchools } from '../../modules/settings.js';

export async function renderPaymentsPage(user) {
  if (user?.role === 'student') {
    const page = document.createElement('div');
    page.className = 'page';
    page.innerHTML = `
      <h2>Access restricted</h2>
      <p>Payment management is available to authorised school staff.</p>
      <p>View your personal fee information through My Progress.</p>
    `;
    return page;
  }
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Fee Payments</h2><h3>Fee Payment Form</h3>'; 
  const canCreate = hasPermission(user, 'payments', 'create');
  const canEdit = hasPermission(user, 'payments', 'edit');
  const canDelete = hasPermission(user, 'payments', 'delete');

  const { results: students } = await listStudents(user, { pageSize: 500 });
  const paymentSchools = user.role === 'super_admin' ? await listSchools(user).catch(() => []) : [];
  const filters = addStudentFilters(page, students, { includeSchool: user.role === 'super_admin', schools: paymentSchools });
  const filteredStudents = () => filters.apply();

  if (canCreate) {
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = `
      <label><span class="field-label">Student</span><select name="studentId" required>
        <option value="">Select Student</option>
        ${students.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)}</option>`).join('')}
      </select></label>
      <label><span class="field-label">Amount (KES)</span>
        <input name="amount" type="number" min="1" placeholder="e.g. 1500" required></label>
      <select name="method"><option value="mpesa">M-Pesa</option><option value="cash">Cash</option><option value="bank">Bank</option></select>
      <label><span class="field-label">Reference / M-Pesa code</span>
        <input name="reference" placeholder="Optional"></label>
      <label><span class="field-label">Term</span>
        <input name="term" placeholder="e.g. Term 2 2025" required></label>
      <button type="submit">${iconHTML('plus', 15)}<span>Record Payment</span></button>
    `;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await recordPayment(user, {
          studentId: fd.get('studentId'), amount: Number(fd.get('amount')), method: fd.get('method'),
          reference: fd.get('reference'), term: fd.get('term')
        });
        showToast('Payment recorded', 'success');
        form.reset();
        renderList();
      } catch (err) { showToast(err.message, 'danger'); }
    };
    page.appendChild(form);
  }

  const listContainer = document.createElement('div');
  page.appendChild(listContainer);

  function openEditModal(payment) {
    const body = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = `
      <input name="amount" type="number" min="1" required value="${payment.amount}">
      <select name="method">
        <option value="mpesa" ${payment.method === 'mpesa' ? 'selected' : ''}>M-Pesa</option>
        <option value="cash" ${payment.method === 'cash' ? 'selected' : ''}>Cash</option>
        <option value="bank" ${payment.method === 'bank' ? 'selected' : ''}>Bank</option>
      </select>
      <input name="reference" placeholder="Reference / M-Pesa code" value="${sanitize(payment.reference || '')}">
      <input name="term" required value="${sanitize(payment.term || '')}">
      <button type="submit">Save changes</button>
    `;
    body.appendChild(form);
    const overlay = openModal({ title: 'Edit payment', bodyEl: body });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await updatePayment(user, payment.id, {
          amount: Number(fd.get('amount')),
          method: fd.get('method'),
          reference: fd.get('reference'),
          term: fd.get('term')
        });
        showToast('Payment updated', 'success');
        overlay.remove();
        filters.element.addEventListener('filterschange', () => {
    const select = page.querySelector('select[name=studentId]');
    if (select) { const keep=select.value; select.innerHTML='<option value="">Select Student</option>'+filteredStudents().map(s=>`<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} — Grade ${s.grade} ${sanitize(s.class||'')}</option>`).join(''); if (filteredStudents().some(s=>s.id===keep)) select.value=keep; }
    renderList();
  });
  await renderList();
      } catch (err) { showToast(err.message, 'danger'); }
    };
  }

  async function renderList() {
    const payments = await getPaymentsForSchool(user);
    const visibleIds = new Set(filteredStudents().map(s=>s.id));
    const byId = Object.fromEntries(students.map(s => [s.id, s]));
    listContainer.innerHTML = '';
    const columns = [
      { label: 'Student', render: r => byId[r.studentId] ? `${byId[r.studentId].firstName} ${byId[r.studentId].lastName}` : r.studentId },
      { key: 'amount', label: 'Amount (KES)' },
      { key: 'method', label: 'Method' },
      { key: 'reference', label: 'Reference' },
      { key: 'term', label: 'Term' }
    ];
    if (canEdit || canDelete) {
      columns.push({
        label: 'Actions',
        render: (r) => {
          const wrap = document.createElement('span');
          wrap.style.display = 'inline-flex';
          wrap.style.gap = '6px';
          if (canEdit) {
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'btn-secondary';
            editBtn.textContent = 'Edit';
            editBtn.disabled = Boolean(r.isAnonymized || r.anonymizedAt || r.anonymized_at || r.is_anonymized);\n            editBtn.onclick = () => openEditModal(r);
            wrap.appendChild(editBtn);
          }
          if (canDelete) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.innerHTML = `${iconHTML('trash', 14)}<span>Delete</span>`;
            btn.onclick = async () => {
              showToast('Payment deletion is disabled. Financial ledger entries must be retained; use a correction or reversal process.', 'warning');
            };
            wrap.appendChild(btn);
          }
          return wrap;
        }
      });
    }
    const isAnonymized = p => Boolean(p.isAnonymized || p.anonymizedAt || p.anonymized_at || p.is_anonymized);
    const retained = payments.filter(isAnonymized);
    const linked = payments.filter(p => !isAnonymized(p) && visibleIds.has(p.studentId));
    listContainer.appendChild(renderTable(columns, linked));

    if (retained.length) {
      const retainedSection = document.createElement('section');
      retainedSection.className = 'payment-retained-ledger';
      const heading = document.createElement('h3');
      heading.textContent = 'Anonymised retained fee ledger';
      const note = document.createElement('p');
      note.textContent = 'These entries are retained for financial reporting and are no longer linked to individual learners or staff.';
      retainedSection.append(heading, note);
      retainedSection.appendChild(renderTable([
        { key: 'amount', label: 'Amount (KES)' },
        { key: 'method', label: 'Method' },
        { key: 'term', label: 'Term' },
        { key: 'paidAt', label: 'Payment date' },
        { label: 'Status', render: () => 'Anonymised — retained' }
      ], retained));
      listContainer.appendChild(retainedSection);
    }
  }
  filters.element.addEventListener('filterschange', () => {
    const select = page.querySelector('select[name=studentId]');
    if (select) { const keep=select.value; select.innerHTML='<option value="">Select Student</option>'+filteredStudents().map(s=>`<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} — Grade ${s.grade} ${sanitize(s.class||'')}</option>`).join(''); if (filteredStudents().some(s=>s.id===keep)) select.value=keep; }
    renderList();
  });
  await renderList();

  return page;
}
