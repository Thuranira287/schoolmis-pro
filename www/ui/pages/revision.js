// Revision hub: past papers, assignments, materials + quizzes.
import {
  listMaterials, createMaterial, deleteMaterial,
  listQuizzes, createQuiz, deleteQuiz, getQuiz, submitQuizAttempt, listAttemptsForQuiz,
  canUploadRevision, canManageQuizzes, MATERIAL_TYPES
} from '../../modules/revision.js';
import { showToast, renderTable } from '../components.js';
import { sanitize } from '../../security/sanitize.js';

const TYPE_LABEL = {
  past_paper: 'Past paper',
  assignment: 'Assignment',
  revision: 'Revision material'
};

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export async function renderRevisionPage(user) {
  const page = document.createElement('div');
  page.className = 'page';
  page.innerHTML = `<h2>Revision</h2>
    <p class="hint">Past papers, assignments, revision materials and short quizzes.
    Teachers upload materials and quizzes for learners offline or online.</p>`;

  const tabs = document.createElement('div');
  tabs.className = 'form-actions';
  tabs.style.marginBottom = '1rem';
  const btnMat = document.createElement('button');
  btnMat.type = 'button';
  btnMat.className = 'btn-primary';
  btnMat.textContent = 'Materials & past papers';
  const btnQuiz = document.createElement('button');
  btnQuiz.type = 'button';
  btnQuiz.className = 'btn-secondary';
  btnQuiz.textContent = 'Quizzes';
  tabs.append(btnMat, btnQuiz);
  page.appendChild(tabs);

  const host = document.createElement('div');
  page.appendChild(host);

  async function showMaterials() {
    btnMat.className = 'btn-primary';
    btnQuiz.className = 'btn-secondary';
    host.innerHTML = '';

    if (canUploadRevision(user)) {
      const form = document.createElement('form');
      form.className = 'stack-form settings-card';
      form.innerHTML = `
        <h3>Upload material</h3>
        <label><span class="field-label">Title</span>
          <input name="title" required maxlength="160" placeholder="e.g. Grade 10 Maths Paper 1 2025"></label>
        <label><span class="field-label">Type</span>
          <select name="type">
            <option value="past_paper">Past paper</option>
            <option value="assignment">Assignment</option>
            <option value="revision">Revision material</option>
          </select></label>
        <label><span class="field-label">Subject</span>
          <input name="subject" placeholder="e.g. Mathematics"></label>
        <label><span class="field-label">Grade</span>
          <select name="grade">
            <option value="">All grades</option>
            ${[1,2,3,4,5,6,7,8,9,10,11,12].map(g => `<option value="${g}">Grade ${g}</option>`).join('')}
          </select></label>
        <label class="full-width"><span class="field-label">Description (optional)</span>
          <textarea name="description" rows="2" maxlength="800"></textarea></label>
        <label class="full-width"><span class="field-label">File (PDF / image, small)</span>
          <input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"></label>
        <label class="full-width"><span class="field-label">Or external link</span>
          <input name="externalUrl" type="url" placeholder="https://…"></label>
        <div class="form-actions"><button type="submit" class="btn-primary">Upload</button></div>
        <p class="hint">Prefer a link for large files. Offline file store is limited to roughly 800KB.</p>`;
      form.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        try {
          let fileData = null, fileName = '', mimeType = '';
          const file = form.querySelector('[name=file]').files[0];
          if (file) {
            fileData = await readFileAsDataUrl(file);
            fileName = file.name;
            mimeType = file.type || '';
          }
          await createMaterial(user, {
            title: fd.get('title'),
            type: fd.get('type'),
            subject: fd.get('subject'),
            grade: fd.get('grade'),
            description: fd.get('description'),
            externalUrl: fd.get('externalUrl'),
            fileData, fileName, mimeType
          });
          form.reset();
          showToast('Material uploaded', 'success');
          await renderMaterialList();
        } catch (err) { showToast(err.message, 'danger'); }
      };
      host.appendChild(form);
    }

    const filters = document.createElement('div');
    filters.className = 'inline-form';
    filters.innerHTML = `
      <label><span class="field-label">Type</span>
        <select name="type">
          <option value="">All types</option>
          ${MATERIAL_TYPES.map(t => `<option value="${t}">${TYPE_LABEL[t]}</option>`).join('')}
        </select></label>
      <label><span class="field-label">Grade</span>
        <select name="grade">
          <option value="">All</option>
          ${[1,2,3,4,5,6,7,8,9,10,11,12].map(g => `<option value="${g}">Grade ${g}</option>`).join('')}
        </select></label>
      <button type="button" class="btn-secondary" id="mat-filter">Filter</button>`;
    host.appendChild(filters);

    const listHost = document.createElement('div');
    host.appendChild(listHost);

    async function renderMaterialList() {
      const type = filters.querySelector('[name=type]').value;
      const grade = filters.querySelector('[name=grade]').value;
      const rows = await listMaterials(user, { type, grade });
      listHost.innerHTML = '';
      if (!rows.length) {
        listHost.innerHTML = '<p class="hint">No materials yet.</p>';
        return;
      }
      const columns = [
        { key: 'title', label: 'Title' },
        { label: 'Type', render: r => TYPE_LABEL[r.type] || r.type },
        { key: 'subject', label: 'Subject' },
        { label: 'Grade', render: r => r.grade != null ? `Grade ${r.grade}` : 'All' },
        { label: 'By', render: r => r.uploadedByName || '—' },
        {
          label: 'Open',
          render: r => {
            const wrap = document.createElement('span');
            wrap.style.display = 'inline-flex';
            wrap.style.gap = '6px';
            if (r.externalUrl) {
              const a = document.createElement('a');
              a.href = r.externalUrl;
              a.target = '_blank';
              a.rel = 'noopener';
              a.className = 'btn-secondary';
              a.textContent = 'Link';
              wrap.appendChild(a);
            }
            if (r.fileData) {
              const a = document.createElement('a');
              a.href = r.fileData;
              a.download = r.fileName || 'material';
              a.className = 'btn-secondary';
              a.textContent = 'Download';
              wrap.appendChild(a);
            }
            return wrap;
          }
        }
      ];
      if (canUploadRevision(user)) {
        columns.push({
          label: 'Actions',
          render: r => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-secondary';
            btn.textContent = 'Delete';
            btn.onclick = async () => {
              if (!confirm('Delete this material?')) return;
              try {
                await deleteMaterial(user, r.id);
                showToast('Deleted', 'success');
                await renderMaterialList();
              } catch (err) { showToast(err.message, 'danger'); }
            };
            return btn;
          }
        });
      }
      listHost.appendChild(renderTable(columns, rows));
    }
    filters.querySelector('#mat-filter').onclick = () => renderMaterialList();
    await renderMaterialList();
  }

  async function showQuizzes() {
    btnQuiz.className = 'btn-primary';
    btnMat.className = 'btn-secondary';
    host.innerHTML = '';

    if (canManageQuizzes(user)) {
      const form = document.createElement('form');
      form.className = 'stack-form settings-card';
      form.innerHTML = `
        <h3>Create quiz</h3>
        <label><span class="field-label">Title</span>
          <input name="title" required maxlength="160" placeholder="e.g. Grade 10 Algebra quick check"></label>
        <label><span class="field-label">Subject</span>
          <input name="subject" placeholder="e.g. Mathematics"></label>
        <label><span class="field-label">Grade</span>
          <select name="grade">
            <option value="">All grades</option>
            ${[1,2,3,4,5,6,7,8,9,10,11,12].map(g => `<option value="${g}">Grade ${g}</option>`).join('')}
          </select></label>
        <label class="full-width"><span class="field-label">Instructions (optional)</span>
          <textarea name="instructions" rows="2"></textarea></label>
        <div id="quiz-questions"></div>
        <div class="form-actions">
          <button type="button" class="btn-secondary" id="add-q">+ Add question</button>
          <button type="submit" class="btn-primary">Save quiz</button>
        </div>`;
      const qHost = form.querySelector('#quiz-questions');
      function addQuestionRow() {
        const box = document.createElement('div');
        box.className = 'settings-card';
        box.style.marginTop = '0.5rem';
        box.innerHTML = `
          <label class="full-width"><span class="field-label">Question</span>
            <input name="prompt" required placeholder="Question text"></label>
          <label><span class="field-label">Option A</span><input name="opt0" required></label>
          <label><span class="field-label">Option B</span><input name="opt1" required></label>
          <label><span class="field-label">Option C</span><input name="opt2" placeholder="Optional"></label>
          <label><span class="field-label">Option D</span><input name="opt3" placeholder="Optional"></label>
          <label><span class="field-label">Correct</span>
            <select name="correct">
              <option value="0">A</option>
              <option value="1">B</option>
              <option value="2">C</option>
              <option value="3">D</option>
            </select></label>
          <button type="button" class="btn-secondary rm-q">Remove</button>`;
        box.querySelector('.rm-q').onclick = () => box.remove();
        qHost.appendChild(box);
      }
      form.querySelector('#add-q').onclick = () => addQuestionRow();
      addQuestionRow();
      form.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const questions = [];
        qHost.querySelectorAll('.settings-card').forEach(box => {
          const prompt = box.querySelector('[name=prompt]').value;
          const options = [0,1,2,3].map(i => box.querySelector(`[name=opt${i}]`).value).filter(Boolean);
          const correctIndex = Number(box.querySelector('[name=correct]').value);
          questions.push({ prompt, options, correctIndex });
        });
        try {
          await createQuiz(user, {
            title: fd.get('title'),
            subject: fd.get('subject'),
            grade: fd.get('grade'),
            instructions: fd.get('instructions'),
            questions
          });
          showToast('Quiz saved', 'success');
          form.querySelector('[name=title]').value = '';
          qHost.innerHTML = '';
          addQuestionRow();
          await renderQuizList();
        } catch (err) { showToast(err.message, 'danger'); }
      };
      host.appendChild(form);
    }

    const listHost = document.createElement('div');
    host.appendChild(listHost);

    async function openTakeQuiz(quizId) {
      const quiz = await getQuiz(user, quizId);
      if (!quiz) return showToast('Quiz not found', 'danger');
      const panel = document.createElement('div');
      panel.className = 'settings-card';
      panel.innerHTML = `<h3>${sanitize(quiz.title)}</h3>
        <p class="hint">${sanitize(quiz.instructions || '')}</p>`;
      const form = document.createElement('form');
      (quiz.questions || []).forEach((q, qi) => {
        const block = document.createElement('fieldset');
        block.style.marginBottom = '0.75rem';
        block.innerHTML = `<legend><strong>Q${qi + 1}.</strong> ${sanitize(q.prompt)}</legend>`;
        (q.options || []).forEach((opt, oi) => {
          const id = `q${qi}_o${oi}`;
          const label = document.createElement('label');
          label.style.display = 'block';
          label.innerHTML = `<input type="radio" name="q${qi}" value="${oi}" required> ${sanitize(opt)}`;
          block.appendChild(label);
        });
        form.appendChild(block);
      });
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'btn-primary';
      submit.textContent = 'Submit answers';
      form.appendChild(submit);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const answers = {};
        (quiz.questions || []).forEach((_, qi) => {
          const sel = form.querySelector(`input[name=q${qi}]:checked`);
          if (sel) answers[qi] = Number(sel.value);
        });
        try {
          const attempt = await submitQuizAttempt(user, quizId, answers);
          showToast(`Score: ${attempt.score}/${attempt.total} (${attempt.percent}%)`, 'success');
          panel.innerHTML = `<h3>Result — ${sanitize(quiz.title)}</h3>
            <p><strong>${attempt.score}/${attempt.total}</strong> correct (${attempt.percent}%).</p>
            <button type="button" class="btn-secondary" id="back-quizzes">Back to quizzes</button>`;
          panel.querySelector('#back-quizzes').onclick = () => showQuizzes();
        } catch (err) { showToast(err.message, 'danger'); }
      };
      panel.appendChild(form);
      listHost.innerHTML = '';
      listHost.appendChild(panel);
    }

    async function renderQuizList() {
      const rows = await listQuizzes(user);
      listHost.innerHTML = '<h3>Available quizzes</h3>';
      if (!rows.length) {
        listHost.innerHTML += '<p class="hint">No quizzes yet.</p>';
        return;
      }
      const columns = [
        { key: 'title', label: 'Title' },
        { key: 'subject', label: 'Subject' },
        { label: 'Grade', render: r => r.grade != null ? `Grade ${r.grade}` : 'All' },
        { label: 'Questions', render: r => (r.questions || []).length },
        { label: 'By', render: r => r.createdByName || '—' },
        {
          label: 'Open',
          render: r => {
            const wrap = document.createElement('span');
            wrap.style.display = 'inline-flex';
            wrap.style.gap = '6px';
            const take = document.createElement('button');
            take.type = 'button';
            take.className = 'btn-primary';
            take.textContent = user.role === 'student' ? 'Take quiz' : 'Preview / take';
            take.onclick = () => openTakeQuiz(r.id);
            wrap.appendChild(take);
            if (canManageQuizzes(user)) {
              const del = document.createElement('button');
              del.type = 'button';
              del.className = 'btn-secondary';
              del.textContent = 'Delete';
              del.onclick = async () => {
                if (!confirm('Delete this quiz?')) return;
                try {
                  await deleteQuiz(user, r.id);
                  showToast('Quiz deleted', 'success');
                  await renderQuizList();
                } catch (err) { showToast(err.message, 'danger'); }
              };
              wrap.appendChild(del);
              const att = document.createElement('button');
              att.type = 'button';
              att.className = 'btn-secondary';
              att.textContent = 'Attempts';
              att.onclick = async () => {
                try {
                  const attempts = await listAttemptsForQuiz(user, r.id);
                  if (!attempts.length) return showToast('No attempts yet', 'info');
                  const lines = attempts.slice(0, 30).map(a =>
                    `${a.studentName || a.userId}: ${a.score}/${a.total} (${a.percent}%) · ${a.submittedAt ? new Date(a.submittedAt).toLocaleString() : ''}`
                  ).join('\n');
                  alert(lines);
                } catch (err) { showToast(err.message, 'danger'); }
              };
              wrap.appendChild(att);
            }
            return wrap;
          }
        }
      ];
      listHost.appendChild(renderTable(columns, rows));
    }
    await renderQuizList();
  }

  btnMat.onclick = () => showMaterials();
  btnQuiz.onclick = () => showQuizzes();
  await showMaterials();
  return page;
}
