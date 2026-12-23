import { listSchools } from '../../modules/settings.js';
import {
  classAveragesBySubject,
  classAveragesByClass,
  averagesBySubjectInGroup
} from '../../modules/analytics.js';
import { listStudents } from '../../modules/students.js';
import { renderBarChart } from '../charts.js';
import { renderTable } from '../components.js';
import { sanitize } from '../../security/sanitize.js';

export async function renderAnalyticsPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<h2>Analytics</h2>';

  let selectedSchoolId = user.role === 'super_admin' ? null : user.schoolId;

  if (user.role === 'super_admin') {
    const schools = await listSchools(user).catch(() => []);
    const bar = document.createElement('form');
    bar.className = 'inline-form';
    bar.innerHTML = `
      <label><span class="field-label">School</span>
        <select name="schoolId">
          <option value="">Select a school…</option>
          ${schools.map(s => `<option value="${sanitize(s.adminKey || s.id)}">${sanitize(s.name || s.adminKey)}</option>`).join('')}
        </select>
      </label>
      <button type="submit">Show school</button>
    `;
    bar.onsubmit = async (e) => {
      e.preventDefault();
      selectedSchoolId = bar.schoolId.value || null;
      if (!selectedSchoolId) return;
      await renderBody();
    };
    page.appendChild(bar);
  } else {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'Analytics for your school only (not platform-wide). Filter by grade, stream, or subject — e.g. Grade 10 English or Grade 11 West.';
    page.appendChild(note);
  }

  const filter = document.createElement('form');
  filter.className = 'inline-form list-filters';
  filter.innerHTML = `
    <label><span class="field-label">Grade</span>
      <select name="grade"><option value="">All grades</option>
        ${Array.from({ length: 12 }, (_, i) => i + 1).map(g => `<option value="${g}">Grade ${g}</option>`).join('')}
      </select></label>
    <label><span class="field-label">Stream</span>
      <input name="stream" placeholder="e.g. West (optional)"></label>
    <label><span class="field-label">Subject</span>
      <input name="subject" placeholder="e.g. English (optional)"></label>
    <button type="submit">Apply filters</button>
  `;
  page.appendChild(filter);

  const body = document.createElement('div');
  page.appendChild(body);

  filter.onsubmit = async (e) => {
    e.preventDefault();
    await renderBody();
  };

  async function renderBody() {
    if (user.role === 'super_admin' && !selectedSchoolId) {
      body.innerHTML = '<p class="hint">Select a school to avoid mixing results across schools.</p>';
      return;
    }
    body.innerHTML = '<p class="loading">Loading…</p>';
    const fd = new FormData(filter);
    const grade = fd.get('grade') || null;
    const stream = (fd.get('stream') || '').trim() || null;
    const subject = (fd.get('subject') || '').trim() || null;

    const bySubject = (grade || stream || subject)
      ? await averagesBySubjectInGroup(user, { grade, stream, subject, schoolId: selectedSchoolId })
      : await classAveragesBySubject(user, selectedSchoolId);

    let byClass = await classAveragesByClass(user, selectedSchoolId);
    if (grade) byClass = byClass.filter(c => String(c.grade) === String(grade));
    if (stream) byClass = byClass.filter(c => String(c.stream || '').toLowerCase() === stream.toLowerCase());

    body.innerHTML = '';
    const title = document.createElement('h3');
    title.textContent = [
      'Subject analysis',
      grade ? `Grade ${grade}` : null,
      stream || null,
      subject || null
    ].filter(Boolean).join(' · ') || 'By subject (whole school)';
    body.appendChild(title);

    if (bySubject.length) {
      const canvas = document.createElement('canvas');
      canvas.height = 140;
      body.appendChild(canvas);
      try {
        renderBarChart(canvas, bySubject.map(s => ({ label: s.subject, value: s.average })), { label: 'Average %', color: '#4f8ef7' });
      } catch (err) {
        body.appendChild(Object.assign(document.createElement('p'), { className: 'hint', textContent: err.message }));
      }
    }
    body.appendChild(renderTable([
      { key: 'subject', label: 'Subject' },
      { key: 'average', label: 'Average %' },
      { key: 'count', label: 'Entries' }
    ], bySubject));

    const classHeading = document.createElement('h3');
    classHeading.textContent = 'By grade / stream';
    body.appendChild(classHeading);
    if (byClass.length) {
      const canvas = document.createElement('canvas');
      canvas.height = 140;
      body.appendChild(canvas);
      try {
        renderBarChart(canvas, byClass.map(c => ({ label: c.class, value: c.average })), { label: 'Average %', color: '#a78bfa' });
      } catch (err) {
        body.appendChild(Object.assign(document.createElement('p'), { className: 'hint', textContent: err.message }));
      }
    }
    body.appendChild(renderTable([
      { key: 'class', label: 'Grade / Stream' },
      { key: 'average', label: 'Average %' },
      { key: 'count', label: 'Entries' }
    ], byClass));
  }

  if (user.role !== 'super_admin') await renderBody();
  return page;
}
