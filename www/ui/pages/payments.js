import { listStudents } from '../../modules/students.js';
import { recordPayment, getPaymentsForSchool, updatePayment, reversePayment } from '../../modules/payments.js';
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
  const canReverse = hasPermission(user, 'payments', 'reverse');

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

  function openReversalModal(payment) {
    const remaining = Math.max(0, Number(
      payment.netAmount ?? payment.net_amount ?? payment.amount ?? 0
    ));
    if (remaining <= 0) return showToast('This receipt has no remaining balance to reverse.', 'danger');

    const pending = payment.pendingReversalRequest || null;
    const initialAmount = pending ? Number(pending.amount) : remaining;
    const isAnonymizedPayment = Boolean(payment.isAnonymized || payment.anonymizedAt || payment.anonymized_at || payment.is_anonymized);
    const initialReplacement = pending?.replacementPayment || {
      amount: remaining,
      method: payment.method || 'cash',
      reference: payment.reference || '',
      term: payment.term || ''
    };
    const body = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = `
      <p class="hint">Original receipt: KES ${Number(payment.amount || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Remaining unreversed amount: KES ${remaining.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.</p>
      ${pending ? '<p class="hint">An earlier attempt may have reached the server. Retry the same request so its idempotency key prevents a duplicate reversal.</p>' : ''}
      <label><span class="field-label">Reversal amount (KES)</span>
        <input name="amount" type="number" min="0.01" max="${remaining.toFixed(2)}" step="0.01" value="${initialAmount.toFixed(2)}" required></label>
      <label><span class="field-label">Reversal type</span>
        <select name="reversalType" required>
          <option value="refund" ${!pending || pending.reversalType === 'refund' ? 'selected' : ''}>Refund (partial or full)</option>
          <option value="void" ${pending?.reversalType === 'void' ? 'selected' : ''}>Void receipt (full remaining balance)</option>
          <option value="correction" ${pending?.reversalType === 'correction' ? 'selected' : ''} ${isAnonymizedPayment ? 'disabled' : ''}>Correct data entry (full remaining balance)</option>
        </select></label>
      <label><span class="field-label">Reason</span>
        <select name="reasonCode" required>
          <option value="duplicate_receipt" ${pending?.reasonCode === 'duplicate_receipt' ? 'selected' : ''}>Duplicate receipt</option>
          <option value="incorrect_amount" ${pending?.reasonCode === 'incorrect_amount' ? 'selected' : ''}>Incorrect amount</option>
          <option value="overpayment" ${!pending || pending.reasonCode === 'overpayment' ? 'selected' : ''}>Overpayment</option>
          <option value="service_cancelled" ${pending?.reasonCode === 'service_cancelled' ? 'selected' : ''}>Service cancelled</option>
          <option value="data_entry_error" ${pending?.reasonCode === 'data_entry_error' ? 'selected' : ''}>Data-entry error</option>
          <option value="other" ${pending?.reasonCode === 'other' ? 'selected' : ''}>Other</option>
        </select></label>
      <div data-correction-fields ${pending?.reversalType === 'correction' ? '' : 'hidden'}>
        <p class="hint">The original receipt will be fully reversed and a new receipt will be created for the same learner in the same transaction.</p>
        <label><span class="field-label">Corrected receipt amount (KES)</span>
          <input name="replacementAmount" type="number" min="0.01" max="10000000" step="0.01" value="${Number(initialReplacement.amount).toFixed(2)}"></label>
        <label><span class="field-label">Corrected payment method</span>
          <select name="replacementMethod">
            <option value="mpesa" ${initialReplacement.method === 'mpesa' ? 'selected' : ''}>M-Pesa</option>
            <option value="cash" ${initialReplacement.method === 'cash' ? 'selected' : ''}>Cash</option>
            <option value="bank" ${initialReplacement.method === 'bank' ? 'selected' : ''}>Bank</option>
          </select></label>
        <label><span class="field-label">Corrected reference</span>
          <input name="replacementReference" maxlength="200" value="${sanitize(initialReplacement.reference || '')}"></label>
        <label><span class="field-label">Corrected term</span>
          <input name="replacementTerm" maxlength="100" required value="${sanitize(initialReplacement.term || '')}"></label>
      </div>
      <label><span class="field-label">Confirm your password</span>
        <input name="confirmPassword" type="password" autocomplete="current-password" required></label>
      <p class="hint">This action is sent to the school’s cloud ledger. It cannot be completed offline and the original receipt will remain unchanged.</p>
      <button type="submit">Record reversal</button>
    `;
    const amountInput = form.querySelector('[name="amount"]');
    const typeSelect = form.querySelector('[name="reversalType"]');
    const reasonSelect = form.querySelector('[name="reasonCode"]');
    const correctionFields = form.querySelector('[data-correction-fields]');
    const replacementInputs = [...correctionFields.querySelectorAll('input, select')];
    if (pending) {
      amountInput.readOnly = true;
      typeSelect.disabled = true;
      reasonSelect.disabled = true;
      replacementInputs.forEach(input => { input.disabled = true; });
    }
    typeSelect.addEventListener('change', () => {
      const fullOnly = typeSelect.value !== 'refund';
      if (fullOnly) amountInput.value = remaining.toFixed(2);
      amountInput.readOnly = fullOnly;
      correctionFields.hidden = typeSelect.value !== 'correction';
      replacementInputs.forEach(input => { input.required = typeSelect.value === 'correction' && input.name === 'replacementTerm'; });
    });
    body.appendChild(form);
    const overlay = openModal({ title: 'Reverse fee payment', bodyEl: body });
    const idempotencyKey = pending?.idempotencyKey || crypto.randomUUID();

    form.onsubmit = async event => {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      const fd = new FormData(form);
      amountInput.readOnly = true;
      typeSelect.disabled = true;
      reasonSelect.disabled = true;
      try {
        const result = await reversePayment(user, payment.id, {
          amount: pending?.amount ?? Number(fd.get('amount')),
          reversalType: pending?.reversalType ?? fd.get('reversalType'),
          reasonCode: pending?.reasonCode ?? fd.get('reasonCode'),
          replacementPayment: (pending?.reversalType ?? fd.get('reversalType')) === 'correction'
            ? (pending?.replacementPayment || {
                amount: Number(fd.get('replacementAmount')),
                method: fd.get('replacementMethod'),
                reference: fd.get('replacementReference'),
                term: fd.get('replacementTerm')
              })
            : null,
          confirmPassword: fd.get('confirmPassword'),
          idempotencyKey
        });
        showToast(
          result.replacementPayment
            ? `Correction saved. New receipt: ${result.replacementPayment.id}`
            : `Reversal of KES ${Number(result.reversal.amount).toLocaleString('en-KE')} recorded`,
          'success'
        );
        overlay.remove();
        await renderList();
      } catch (err) {
        showToast(err.message, 'danger');
        submit.disabled = false;
        if (Number.isInteger(err.status) && err.status < 500) {
          amountInput.readOnly = false;
          typeSelect.disabled = false;
          reasonSelect.disabled = false;
          replacementInputs.forEach(input => { input.disabled = false; });
        }
      }
    };
  }

  function paymentActions(payment) {
    const wrap = document.createElement('span');
    wrap.style.display = 'inline-flex';
    wrap.style.gap = '6px';
    if (canEdit) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-secondary';
      editBtn.textContent = 'Edit';
      editBtn.disabled = Boolean(payment.isAnonymized || payment.anonymizedAt || payment.anonymized_at || payment.is_anonymized);
      editBtn.onclick = () => openEditModal(payment);
      wrap.appendChild(editBtn);
    }
    if (canDelete) {
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = 'Deletion disabled';
      deleteBtn.disabled = true;
      deleteBtn.title = 'Financial ledger entries are retained. Use an authorised correction or reversal process.';
      wrap.appendChild(deleteBtn);
    }
    if (canReverse) {
      const reverseBtn = document.createElement('button');
      reverseBtn.type = 'button';
      reverseBtn.className = 'btn-secondary';
      reverseBtn.textContent = 'Reverse';
      reverseBtn.disabled = Number(payment.netAmount ?? payment.net_amount ?? payment.amount ?? 0) <= 0;
      reverseBtn.onclick = () => openReversalModal(payment);
      wrap.appendChild(reverseBtn);
    }
    return wrap;
  }

  async function renderList() {
    const payments = await getPaymentsForSchool(user);
    const visibleIds = new Set(filteredStudents().map(s=>s.id));
    const byId = Object.fromEntries(students.map(s => [s.id, s]));
    listContainer.innerHTML = '';
    const columns = [
      { label: 'Student', render: r => byId[r.studentId] ? `${byId[r.studentId].firstName} ${byId[r.studentId].lastName}` : r.studentId },
      { key: 'amount', label: 'Original (KES)' },
      { label: 'Reversed (KES)', render: r => Number(r.reversedAmount ?? r.reversed_amount ?? 0).toLocaleString('en-KE') },
      { label: 'Net (KES)', render: r => Number(r.netAmount ?? r.net_amount ?? r.amount ?? 0).toLocaleString('en-KE') },
      { key: 'method', label: 'Method' },
      { key: 'reference', label: 'Reference' },
      { key: 'term', label: 'Term' }
    ];
    if (canEdit || canDelete || canReverse) columns.push({ label: 'Actions', render: paymentActions });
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
      const retainedColumns = [
        { key: 'amount', label: 'Original (KES)' },
        { label: 'Reversed (KES)', render: r => Number(r.reversedAmount ?? r.reversed_amount ?? 0).toLocaleString('en-KE') },
        { label: 'Net (KES)', render: r => Number(r.netAmount ?? r.net_amount ?? r.amount ?? 0).toLocaleString('en-KE') },
        { key: 'method', label: 'Method' },
        { key: 'term', label: 'Term' },
        { key: 'paidAt', label: 'Payment date' },
        { label: 'Status', render: () => 'Anonymised — retained' }
      ];
      if (canReverse) retainedColumns.push({ label: 'Actions', render: paymentActions });
      retainedSection.appendChild(renderTable(retainedColumns, retained));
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
