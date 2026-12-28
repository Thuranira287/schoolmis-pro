import { listTeachers, createTeacher, updateTeacher, deleteTeacher } from '../../modules/teachers.js';
import { listSchools } from '../../modules/settings.js';
import { hasPermission } from '../../core/rbac.js';
import { showToast, renderTable, openModal } from '../components.js';
import { iconHTML } from '../icons.js';
import { sanitize } from '../../security/sanitize.js';

function parseList(value) {
  return String(value || '').split(',').map(s => s.trim()).filter(Boolean);
}

function classesFromForm(fd) {
  const list = parseList(fd.get('classesTaught'));
  const grade = String(fd.get('assignGrade') || '').trim().replace(/^grade\s+/i, '');
  const stream = String(fd.get('assignStream') || '').trim();
  if (grade && stream) {
    const label = `${grade} ${stream}`.replace(/\s+/g, ' ').trim();
    if (!list.some(c => c.toLowerCase() === label.toLowerCase())) list.push(label);
    if (!list.some(c => c.toLowerCase() === stream.toLowerCase())) list.push(stream);
    if (!list.some(c => c.toLowerCase() === grade.toLowerCase())) list.push(grade);
  } else if (stream) {
    if (!list.some(c => c.toLowerCase() === stream.toLowerCase())) list.push(stream);
  } else if (grade) {
    if (!list.some(c => c.toLowerCase() === grade.toLowerCase())) list.push(grade);
  }
  return list;
}

function teacherFormFields(teacher = null) {
  const isCT = Array.isArray(teacher?.classesTaught) && teacher.classesTaught.length > 0;
  return `
    <label><span class="field-label">First Name</span>
      <input name="firstName" placeholder="First name" required value="${sanitize(teacher?.firstName || '')}"></label>
    <label><span class="field-label">Last Name</span>
      <input name="lastName" placeholder="Last name" required value="${sanitize(teacher?.lastName || '')}"></label>
    <label><span class="field-label">Email</span>
      <input name="email" type="email" placeholder="Must match login account" required value="${sanitize(teacher?.email || '')}"></label>
    <label><span class="field-label">Subjects taught</span>
      <input name="subjects" placeholder="Comma-separated" value="${sanitize((teacher?.subjects || []).join(', '))}"></label>
    <label class="elective-option" style="max-width:none">
      <input type="checkbox" name="isClassTeacher" ${isCT ? 'checked' : ''}>
      <span>Class teacher (attendance for assigned Grade and optional Stream)</span>
    </label>
    <label><span class="field-label">Grade / Stream list (optional)</span>
      <input name="classesTaught" placeholder="e.g. 10 or East or 10 East" value="${sanitize((teacher?.classesTaught || []).join(', '))}"></label>
    <label><span class="field-label">Assign Grade (CBC 1–12)</span>
      <input name="assignGrade" placeholder="e.g. 10 — enough if school has one stream" value=""></label>
    <label><span class="field-label">Assign Stream (optional)</span>
      <input name="assignStream" placeholder="e.g. East / West — only if school uses streams" value=""></label>
    <label><span class="field-label">Class teacher download assignment (exact grade / stream)</span>
      <input name="classTeacherClasses" placeholder="e.g. 8 East, 9 West" value="${sanitize((teacher?.classTeacherClasses ?? teacher?.classesTaught ?? []).join(', '))}">
      <small>Only these assigned grades/streams may be included in batch results downloads. Subject teaching assignments do not grant this access.</small></label>
  `;
}

export async function renderTeachersPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Teachers</h2>';
  const canCreate = hasPermission(user, 'teachers', 'create');
  const canEdit = hasPermission(user, 'teachers', 'edit');
  const canDelete = hasPermission(user, 'teachers', 'delete');

  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'Tick Class teacher and set at least a Grade (e.g. 10) or a Stream, or both (10 East). Single-stream schools only need the Grade. Email must match the login account. Subjects control marks entry.';
  page.appendChild(hint);

  if (canCreate) {
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = teacherFormFields() +
      `<button type="submit">${iconHTML('plus', 15)}<span>Add Teacher</span></button>`;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        const wantCT = fd.get('isClassTeacher') === 'on';
        const classesTaught = classesFromForm(fd);
        if (wantCT && !classesTaught.length) {
          throw new Error('Class teacher needs a Grade (e.g. 10) and/or Stream (e.g. East). Stream is optional for single-stream schools.');
        }
        await createTeacher(user, {
          firstName: fd.get('firstName'), lastName: fd.get('lastName'), email: fd.get('email'),
          subjects: parseList(fd.get('subjects')),
          classesTaught: wantCT ? classesTaught : [],
          classTeacherClasses: parseList(fd.get('classTeacherClasses'))
        });
        showToast('Teacher added', 'success');
        form.reset();
        renderList();
      } catch (err) { showToast(err.message, 'danger'); }
    };
    page.appendChild(form);
  }

  const listContainer = document.createElement('div');
  page.appendChild(listContainer);

  function openEditModal(teacher) {
    const body = document.createElement('div');
    const form = document.createElement('form');
    form.className = 'inline-form';
    form.innerHTML = teacherFormFields(teacher) + '<button type="submit">Save changes</button>';
    body.appendChild(form);
    const overlay = openModal({
      title: `Edit ${teacher.firstName} ${teacher.lastName}`,
      bodyEl: body
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        const wantCT = fd.get('isClassTeacher') === 'on';
        const classesTaught = classesFromForm(fd);
        if (wantCT && !classesTaught.length) {
          throw new Error('Class teacher needs a Grade (e.g. 10) and/or Stream (e.g. East). Stream is optional for single-stream schools.');
        }
        await updateTeacher(user, teacher.id, {
          firstName: fd.get('firstName'), lastName: fd.get('lastName'), email: fd.get('email'),
          subjects: parseList(fd.get('subjects')),
          classesTaught: wantCT ? classesTaught : [],
          classTeacherClasses: parseList(fd.get('classTeacherClasses'))
        });
        showToast('Teacher updated', 'success');
        overlay.remove();
        await renderList();
      } catch (err) { showToast(err.message, 'danger'); }
    };
  }

  async function renderList() {
    const teachers = await listTeachers(user);
    listContainer.innerHTML = '';
    const columns = [
      { key: 'firstName', label: 'First Name' },
      { key: 'lastName', label: 'Last Name' },
      { key: 'email', label: 'Email' },
      { label: 'Subjects', render: r => (r.subjects || []).join(', ') },
      { label: 'Class teacher', render: r => (r.classesTaught && r.classesTaught.length) ? 'Yes' : 'No' },
      { label: 'Grade / Stream', render: r => (r.classesTaught || []).join(', ') || '—' },
      { label: 'Results batch download scope', render: r => (r.classTeacherClasses || []).join(', ') || 'Not assigned' }
    ];
    if (canEdit || canDelete) {
      columns.push({
        label: 'Actions',
        render: r => {
          const wrap = document.createElement('span');
          wrap.style.display = 'inline-flex';
          wrap.style.gap = '6px';
          if (canEdit) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-secondary';
            btn.textContent = 'Edit';
            btn.onclick = () => openEditModal(r);
            wrap.appendChild(btn);
          }
          if (canDelete) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn-danger';
            del.textContent = 'Delete';
            del.onclick = async () => {
              if (!confirm(`Delete teacher ${r.firstName} ${r.lastName}?`)) return;
              try {
                await deleteTeacher(user, r.id);
                showToast('Teacher deleted', 'success');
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
      for (const row of teachers) {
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
      listContainer.appendChild(renderTable(columns, teachers));
    }
  }
  await renderList();

  return page;
}
