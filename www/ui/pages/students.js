import { createStudent, listStudents, updateStudent, deleteStudent } from '../../modules/students.js';
import { listSchools } from '../../modules/settings.js';
import { levelForGrade, subjectsForStudent, SENIOR_SCHOOL_PATHWAYS, classLabel } from '../../core/curriculum.js';
import { hasPermission } from '../../core/rbac.js';
import { getAssignedStreams, isClassTeacher, teacherCoversStudent } from '../../core/class-teacher.js';
import { showToast, renderTable, openModal } from '../components.js';
import { iconHTML } from '../icons.js';
import { sanitize } from '../../security/sanitize.js';
import { addStudentFilters } from '../filter-utils.js';
import { apiFetch } from '../../sync/postgres-client.js';

async function issueStudentActivationCode(user, student) {
  const schoolId = student.schoolId || student.school_id || user.schoolId;
  if (!schoolId) throw new Error('The learner school could not be determined.');
  const result = await apiFetch(`/students/${encodeURIComponent(student.id)}/activation-code`, {
    method: 'POST',
    body: JSON.stringify({ schoolId, expiresInHours: 24 })
  });
  if (!result.code) throw new Error('The server did not return an activation code.');
  const body = document.createElement('div');
  body.className = 'activation-code-panel';
  const description = document.createElement('p');
  description.textContent = 'Give this code securely to the learner or guardian. It can be redeemed once and expires at ' + new Date(result.expiresAt).toLocaleString() + '. It will not be shown again.';
  const input = document.createElement('input');
  input.type = 'text';
  input.readOnly = true;
  input.value = result.code;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Student activation code');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn-secondary';
  copy.textContent = 'Copy activation code';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(result.code);
      showToast('Activation code copied. Store and share it securely.', 'success');
    } catch {
      input.focus();
      input.select();
      showToast('Select and copy the activation code manually.', 'info');
    }
  };
  body.append(description, input, copy);
  openModal({
    title: 'Student activation code',
    bodyEl: body
  });
}

function studentFormFields(student = null) {
  const pathwayOptions = Object.entries(SENIOR_SCHOOL_PATHWAYS)
    .map(([key, value]) => `<option value="${key}" ${student?.pathway === key ? 'selected' : ''}>${value.label}</option>`)
    .join('');
  return `
    <label><span class="field-label">Admission No</span>
      <input name="admNo" placeholder="e.g. ADM001" required value="${sanitize(student?.admNo || '')}"></label>
    <label><span class="field-label">KNEC Assessment No</span>
      <input name="knecNumber" placeholder="Optional" value="${sanitize(student?.knecNumber || '')}"></label>
    <label><span class="field-label">First Name</span>
      <input name="firstName" placeholder="First name" required value="${sanitize(student?.firstName || '')}"></label>
    <label><span class="field-label">Last Name</span>
      <input name="lastName" placeholder="Last name" required value="${sanitize(student?.lastName || '')}"></label>
    <label><span class="field-label">Grade</span>
      <input name="grade" type="number" min="1" max="12" placeholder="1–12" required value="${student?.grade ?? ''}"></label>
    <label><span class="field-label">Stream</span>
      <input name="class" placeholder="Optional e.g. East" value="${sanitize(student?.class || '')}"></label>
    <label><span class="field-label">Pathway</span>
      <select name="pathway">
        <option value="">Senior only (Grades 10–12)</option>
        ${pathwayOptions}
      </select></label>
    <label><span class="field-label">Gender</span>
      <select name="gender">
        <option value="">—</option>
        <option value="Female" ${student?.gender === 'Female' ? 'selected' : ''}>Female</option>
        <option value="Male" ${student?.gender === 'Male' ? 'selected' : ''}>Male</option>
      </select></label>
    <hr class="form-divider" style="grid-column:1/-1;border:none;border-top:1px solid var(--border,#e1e6ee);margin:0.25rem 0">
    <p class="hint" style="grid-column:1/-1;margin:0">Parent / guardian (one per learner). Same phone links siblings to the same guardian.</p>
    <label><span class="field-label">Guardian full name</span>
      <input name="guardianName" placeholder="e.g. Jane Mwende" value="${sanitize(student?.guardianName || '')}"></label>
    <label><span class="field-label">Guardian phone</span>
      <input name="guardianPhone" type="tel" placeholder="e.g. 07xxxxxxxx" value="${sanitize(student?.guardianPhone || student?.guardianContact || '')}"></label>
    <label><span class="field-label">Relation</span>
      <select name="guardianRelation">
        <option value="Parent/Guardian" ${!student?.guardianRelation || student?.guardianRelation === 'Parent/Guardian' ? 'selected' : ''}>Parent/Guardian</option>
        <option value="Father" ${student?.guardianRelation === 'Father' ? 'selected' : ''}>Father</option>
        <option value="Mother" ${student?.guardianRelation === 'Mother' ? 'selected' : ''}>Mother</option>
        <option value="Guardian" ${student?.guardianRelation === 'Guardian' ? 'selected' : ''}>Guardian</option>
        <option value="Other" ${student?.guardianRelation === 'Other' ? 'selected' : ''}>Other</option>
      </select></label>
    <label><span class="field-label">Guardian email (optional)</span>
      <input name="guardianEmail" type="email" placeholder="optional" value="${sanitize(student?.guardianEmail || '')}"></label>
  `;
}

function bindElectives(form, electivesBox, student = null) {
  const refresh = () => {
    const key = form.pathway.value;
    if (!key) { electivesBox.style.display = 'none'; electivesBox.innerHTML = ''; return; }
    electivesBox.style.display = 'block';
    const selected = new Set(student?.electives || []);
    electivesBox.innerHTML = '<p class="hint">Pick exactly 3 electives:</p>' +
      SENIOR_SCHOOL_PATHWAYS[key].electives.map(subject =>
        `<label class="elective-option"><input type="checkbox" name="electives" value="${subject}" ${selected.has(subject) ? 'checked' : ''}> ${subject}</label>`
      ).join('');
  };
  form.pathway.onchange = refresh;
  if (student?.pathway) refresh();
}

export async function renderStudentsPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Students</h2>';
  const canCreate = hasPermission(user, 'students', 'create');
  const canEdit = hasPermission(user, 'students', 'edit');
  const canDelete = hasPermission(user, 'students', 'delete');
  const assignedStreams = user.role === 'teacher' ? await getAssignedStreams(user) : null;
  const classTeacherOk = user.role !== 'teacher' || (await isClassTeacher(user));

  if (canCreate && classTeacherOk) {
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = studentFormFields();
    const electivesBox = document.createElement('div');
    electivesBox.className = 'electives-picker';
    electivesBox.style.display = 'none';
    form.appendChild(electivesBox);
    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.innerHTML = `${iconHTML('plus', 15)}<span>Add Student</span>`;
    form.appendChild(submitBtn);
    bindElectives(form, electivesBox);
    form.onsubmit = async event => {
      event.preventDefault();
      const data = new FormData(form);
      try {
        await createStudent(user, {
          admNo: data.get('admNo'), knecNumber: data.get('knecNumber'),
          firstName: data.get('firstName'), lastName: data.get('lastName'),
          gender: data.get('gender'),
          grade: Number(data.get('grade')), class: data.get('class'),
          pathway: data.get('pathway') || null, electives: data.getAll('electives'),
          guardianName: data.get('guardianName'), guardianPhone: data.get('guardianPhone'),
          guardianRelation: data.get('guardianRelation'), guardianEmail: data.get('guardianEmail'),
          guardianContact: data.get('guardianPhone')
        });
        showToast('Student added', 'success');
        form.reset(); electivesBox.style.display = 'none'; electivesBox.innerHTML = '';
        await renderList();
      } catch (error) { showToast(error.message, 'danger'); }
    };
    page.appendChild(form);
  }

  const listContainer = document.createElement('div');
  const initialStudents = await listStudents(user, { pageSize: 500 });
  const schoolsForFilter = user.role === 'super_admin' ? await listSchools(user).catch(() => []) : [];
  const filters = addStudentFilters(page, initialStudents.results || [], { includeSchool: user.role === 'super_admin', schools: schoolsForFilter });
  page.appendChild(listContainer);

  function openEditModal(student) {
    const body = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = studentFormFields(student);
    const electivesBox = document.createElement('div');
    electivesBox.className = 'electives-picker';
    electivesBox.style.display = 'none';
    form.appendChild(electivesBox);
    bindElectives(form, electivesBox, student);
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Save changes';
    form.appendChild(saveBtn);
    body.appendChild(form);
    const overlay = openModal({ title: `Edit ${student.firstName} ${student.lastName}`, bodyEl: body });
    form.onsubmit = async event => {
      event.preventDefault();
      const data = new FormData(form);
      try {
        await updateStudent(user, student.id, {
          admNo: data.get('admNo'), knecNumber: data.get('knecNumber'),
          firstName: data.get('firstName'), lastName: data.get('lastName'),
          gender: data.get('gender'),
          grade: Number(data.get('grade')), class: data.get('class'),
          pathway: data.get('pathway') || null, electives: data.getAll('electives'),
          guardianName: data.get('guardianName'), guardianPhone: data.get('guardianPhone'),
          guardianRelation: data.get('guardianRelation'), guardianEmail: data.get('guardianEmail'),
          guardianContact: data.get('guardianPhone')
        });
        showToast('Student updated', 'success');
        overlay.remove();
        await renderList();
      } catch (error) { showToast(error.message, 'danger'); }
    };
  }

  async function renderList() {
    const { results } = await listStudents(user, { pageSize: 500 });
    listContainer.innerHTML = '';
    filters.setStudents(results);
    const filteredResults = filters.apply();
    const coverage = {};
    if (user.role === 'teacher') {
      await Promise.all(filteredResults.map(async (row) => {
        coverage[row.id] = await teacherCoversStudent(user, row);
      }));
    }
    const columns = [
      { key: 'admNo', label: 'Admission No' },
      { label: 'KNEC No', render: row => row.knecNumber || '' },
      { key: 'firstName', label: 'First Name' },
      { key: 'lastName', label: 'Last Name' },
      { key: 'grade', label: 'Grade' },
      { label: 'Grade / Stream', render: row => classLabel(row) },
      { label: 'Level', render: row => levelForGrade(row.grade) },
      { label: 'Subjects', render: row => subjectsForStudent(row).join(', ') },
      { key: 'guardianName', label: 'Guardian' },
      { key: 'guardianPhone', label: 'Guardian phone', render: r => r.guardianPhone || r.guardianContact || '—' }
    ];
    if (canEdit || canDelete) {
      columns.push({
        label: 'Actions',
        render: row => {
          const wrap = document.createElement('span');
          wrap.style.display = 'inline-flex';
          wrap.style.gap = '6px';
          const inScope = user.role !== 'teacher' || coverage[row.id] === true;
          if (canEdit && inScope) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-secondary';
            btn.textContent = 'Edit';
            btn.onclick = () => openEditModal(row);
            wrap.appendChild(btn);

            const activationBtn = document.createElement('button');
            activationBtn.type = 'button';
            activationBtn.className = 'btn-secondary';
            activationBtn.textContent = 'Issue activation code';
            activationBtn.onclick = async () => {
              activationBtn.disabled = true;
              try {
                await issueStudentActivationCode(user, row);
              } catch (error) {
                showToast(error.message, 'danger');
              } finally {
                activationBtn.disabled = false;
              }
            };
            wrap.appendChild(activationBtn);
          }
          if (canDelete && inScope) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn-danger';
            del.textContent = 'Delete';
            del.onclick = async () => {
              if (!confirm(`Delete ${row.firstName} ${row.lastName} (${row.admNo})?`)) return;
              try {
                await deleteStudent(user, row.id);
                showToast('Student deleted', 'success');
                await renderList();
              } catch (err) { showToast(err.message, 'danger'); }
            };
            wrap.appendChild(del);
          }
          return wrap;
        }
      });
    }
    if (user.role === 'super_admin') {
      const schools = await listSchools(user).catch(() => []);
      const schoolName = Object.fromEntries(schools.map(s => [s.adminKey || s.id, s.name || s.adminKey]));
      const groups = new Map();
      for (const row of filteredResults) {
        const key = row.schoolId || '__none__';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      for (const [key, rows] of groups) {
        const heading = document.createElement('h3');
        heading.textContent = schoolName[key] || key;
        listContainer.appendChild(heading);
        listContainer.appendChild(renderTable(columns, rows));
      }
    } else {
      listContainer.appendChild(renderTable(columns, filteredResults));
    }
  }

  filters.element.addEventListener('filterschange', () => renderList());
  await renderList();
  return page;
}
