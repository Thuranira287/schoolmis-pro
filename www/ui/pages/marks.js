import { listStudents } from '../../modules/students.js';
import { recordMark, getMarksForStudent, updateMark, deleteMark } from '../../modules/marks.js';
import { subjectsForStudent } from '../../core/curriculum.js';
import { hasPermission } from '../../core/rbac.js';
import { showToast, renderTable, gradeBadge, openModal } from '../components.js';
import { sanitize } from '../../security/sanitize.js';
import { iconHTML } from '../icons.js';
import { addStudentFilters } from '../filter-utils.js';

export async function renderMarksPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Marks Entry</h2>';
  const canCreate = hasPermission(user, 'marks', 'create');
  const canEdit = hasPermission(user, 'marks', 'edit');
  const canDelete = hasPermission(user, 'marks', 'delete');

  const { results: students } = await listStudents(user, { pageSize: 500 });
  const byId = Object.fromEntries(students.map(s => [s.id, s]));
  const filters = addStudentFilters(page, students);
  const refreshStudentOptions = () => {
    const visible = filters.apply();
    const selects = page.querySelectorAll('select[name=studentId]');
    selects.forEach(select => { const previous = select.value; select.innerHTML = '<option value="">Select Student</option>' + visible.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${sanitize(s.admNo)})</option>`).join(''); if (visible.some(s=>s.id===previous)) select.value=previous; });
  };
  filters.element.addEventListener('filterschange', refreshStudentOptions);

  let activeStudentId = null;

  if (canCreate) {
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = `
      <label><span class="field-label">Student</span><select name="studentId" required>
        <option value="">Select Student</option>
        ${students.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${sanitize(s.admNo)})</option>`).join('')}
      </select></label>
      <label><span class="field-label">Subject</span><select name="subject" required disabled><option value="">Select a student first</option></select></label>
      <label><span class="field-label">Score</span>
        <input name="score" type="number" min="0" max="100" placeholder="0–100" required></label>
      <label><span class="field-label">Term</span>
        <input name="term" placeholder="e.g. Term 2 2025" required></label>
      <button type="submit">${iconHTML('plus', 15)}<span>Record Mark</span></button>
    `;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await recordMark(user, {
          studentId: fd.get('studentId'), subject: fd.get('subject'),
          score: Number(fd.get('score')), term: fd.get('term')
        });
        showToast('Mark recorded', 'success');
        form.score.value = '';
        if (fd.get('studentId')) await renderMarksFor(fd.get('studentId'));
      } catch (err) { showToast(err.message, 'danger'); }
    };
    page.appendChild(form);

    form.studentId.onchange = () => {
      const student = byId[form.studentId.value];
      if (!student) {
        form.subject.disabled = true;
        form.subject.innerHTML = '<option value="">Select a student first</option>';
        return;
      }
      const subjects = subjectsForStudent(student);
      form.subject.disabled = false;
      form.subject.innerHTML = subjects.map(s => `<option value="${s}">${s}</option>`).join('');
      renderMarksFor(student.id);
    };
  } else {
    const picker = document.createElement('form');
    picker.className = 'inline-form';
    picker.innerHTML = `
      <select name="studentId" required>
        <option value="">Select Student</option>
        ${students.map(s => `<option value="${s.id}">${sanitize(s.firstName)} ${sanitize(s.lastName)} (${sanitize(s.admNo)})</option>`).join('')}
      </select>
    `;
    picker.studentId.onchange = () => {
      if (picker.studentId.value) renderMarksFor(picker.studentId.value);
    };
    page.appendChild(picker);
  }

  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'Subjects are filtered to the learner\'s enrolment. Teachers may only record subjects assigned on their teacher profile.';
  page.appendChild(hint);

  const marksContainer = document.createElement('div');
  page.appendChild(marksContainer);

  function openEditModal(mark) {
    const student = byId[mark.studentId];
    const subjects = student ? subjectsForStudent(student) : [mark.subject];
    const body = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = `
      <select name="subject" required>
        ${subjects.map(s => `<option value="${s}" ${s === mark.subject ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      <input name="score" type="number" min="0" max="100" required value="${mark.score}">
      <input name="term" required value="${sanitize(mark.term || '')}">
      <label><span class="field-label">Remarks</span><input name="remarks" placeholder="Optional" value="${sanitize(mark.remarks || '')}"></label>
      <button type="submit">Save changes</button>
    `;
    body.appendChild(form);
    const overlay = openModal({ title: 'Edit mark', bodyEl: body });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await updateMark(user, mark.id, {
          subject: fd.get('subject'),
          score: Number(fd.get('score')),
          term: fd.get('term'),
          remarks: fd.get('remarks')
        });
        showToast('Mark updated', 'success');
        overlay.remove();
        if (activeStudentId) await renderMarksFor(activeStudentId);
      } catch (err) { showToast(err.message, 'danger'); }
    };
  }

  async function renderMarksFor(studentId) {
    activeStudentId = studentId;
    const marks = await getMarksForStudent(user, studentId);
    marksContainer.innerHTML = '';
    const columns = [
      { key: 'subject', label: 'Subject' },
      { key: 'score', label: 'Score' },
      { label: 'Grade', render: r => gradeBadge(r.grade) },
      { key: 'term', label: 'Term' }
    ];
    if (canEdit || canDelete) {
      columns.push({
        label: 'Actions',
        render: r => {
          const wrap = document.createElement('span');
          wrap.style.display = 'inline-flex';
          wrap.style.gap = '6px';
          if (canEdit) {
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'btn-secondary';
            editBtn.textContent = 'Edit';
            editBtn.onclick = () => openEditModal(r);
            wrap.appendChild(editBtn);
          }
          if (canDelete) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-danger';
            delBtn.textContent = 'Delete';
            delBtn.onclick = async () => {
              if (!confirm('Delete this mark permanently?')) return;
              try {
                await deleteMark(user, r.id);
                showToast('Mark deleted', 'success');
                await renderMarksFor(studentId);
              } catch (err) { showToast(err.message, 'danger'); }
            };
            wrap.appendChild(delBtn);
          }
          return wrap;
        }
      });
    }
    marksContainer.appendChild(renderTable(columns, marks));
  }

  return page;
}
