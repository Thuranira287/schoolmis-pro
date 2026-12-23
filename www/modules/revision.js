// Revision: past papers, assignments, materials + quizzes (offline-first).
import { dbPut, dbGet, dbDelete, dbGetAllForSchool, dbGetAll } from '../core/db.js';
import { scopeToSchool, assertSameSchool } from '../core/tenant.js';
import { writeAuditLog } from '../core/audit.js';
import { sanitize } from '../security/sanitize.js';

const MATERIAL_TYPES = ['past_paper', 'assignment', 'revision'];
const MAX_FILE_CHARS = 1_200_000; // ~0.9MB base64 ceiling for IndexedDB comfort

export function canUploadRevision(user) {
  return ['super_admin', 'admin', 'principal', 'deputy_principal', 'teacher'].includes(user?.role);
}

export function canManageQuizzes(user) {
  return canUploadRevision(user);
}

function schoolRows(store, user) {
  if (user.role === 'super_admin' && !user.schoolId) return dbGetAll(store);
  return dbGetAllForSchool(store, user.schoolId);
}

export async function listMaterials(user, { grade = '', subject = '', type = '' } = {}) {
  let rows = await schoolRows('revision_materials', user);
  rows = rows || [];
  if (user.role === 'student') {
    // Prefer own grade when known
    const g = user.grade != null ? String(user.grade) : null;
    if (g) rows = rows.filter(r => !r.grade || String(r.grade) === g);
  }
  if (grade) rows = rows.filter(r => String(r.grade) === String(grade));
  if (subject) rows = rows.filter(r => String(r.subject || '').toLowerCase() === String(subject).toLowerCase());
  if (type) rows = rows.filter(r => r.type === type);
  return rows.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function createMaterial(user, data) {
  if (!canUploadRevision(user)) throw new Error('Only teachers and school admins can upload revision materials.');
  const title = sanitize(String(data.title || '').trim());
  if (!title) throw new Error('Title is required.');
  const type = MATERIAL_TYPES.includes(data.type) ? data.type : 'revision';
  const subject = sanitize(String(data.subject || '').trim());
  const grade = data.grade != null && data.grade !== '' ? Number(data.grade) : null;
  const description = sanitize(String(data.description || '').trim());
  const externalUrl = String(data.externalUrl || '').trim();
  let fileName = sanitize(String(data.fileName || '').trim());
  let fileData = data.fileData || null;
  let mimeType = sanitize(String(data.mimeType || '').trim());

  if (fileData && String(fileData).length > MAX_FILE_CHARS) {
    throw new Error('File is too large for offline storage. Use a smaller PDF/image (under ~800KB) or paste an external link instead.');
  }
  if (!fileData && !externalUrl) {
    throw new Error('Attach a file or provide an external link (Google Drive, etc.).');
  }
  if (externalUrl && !/^https?:\/\//i.test(externalUrl)) {
    throw new Error('External link must start with http:// or https://');
  }

  const record = scopeToSchool({
    title,
    type,
    subject,
    grade,
    description,
    externalUrl: externalUrl || '',
    fileName: fileName || '',
    fileData: fileData || null,
    mimeType: mimeType || '',
    uploadedBy: user.id,
    uploadedByName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.name || user.email || user.role,
    createdAt: new Date().toISOString()
  }, user);

  const saved = await dbPut('revision_materials', record);
  await writeAuditLog(user.id, 'revision_material_uploaded', { id: saved.id, type, title });
  return saved;
}

export async function deleteMaterial(user, id) {
  if (!canUploadRevision(user)) throw new Error('Not allowed to delete materials.');
  const existing = await dbGet('revision_materials', id);
  if (!existing) throw new Error('Material not found.');
  if (user.role !== 'super_admin') assertSameSchool(existing, user);
  if (user.role === 'teacher' && existing.uploadedBy && existing.uploadedBy !== user.id) {
    throw new Error('You can only delete materials you uploaded.');
  }
  await dbDelete('revision_materials', id);
  await writeAuditLog(user.id, 'revision_material_deleted', { id });
}

export async function listQuizzes(user, { grade = '', subject = '' } = {}) {
  let rows = await schoolRows('quizzes', user);
  rows = (rows || []).filter(q => q.published !== false || canManageQuizzes(user));
  if (user.role === 'student' && user.grade != null) {
    rows = rows.filter(q => !q.grade || String(q.grade) === String(user.grade));
  }
  if (grade) rows = rows.filter(q => String(q.grade) === String(grade));
  if (subject) rows = rows.filter(q => String(q.subject || '').toLowerCase() === String(subject).toLowerCase());
  return rows.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function getQuiz(user, id) {
  const q = await dbGet('quizzes', id);
  if (!q) return null;
  if (user.role !== 'super_admin') assertSameSchool(q, user);
  return q;
}

/**
 * questions: [{ prompt, options: string[2..6], correctIndex: number }]
 */
export async function createQuiz(user, data) {
  if (!canManageQuizzes(user)) throw new Error('Only teachers and school admins can create quizzes.');
  const title = sanitize(String(data.title || '').trim());
  if (!title) throw new Error('Quiz title is required.');
  const questions = Array.isArray(data.questions) ? data.questions : [];
  if (questions.length < 1) throw new Error('Add at least one question.');
  const cleaned = questions.map((q, i) => {
    const prompt = sanitize(String(q.prompt || '').trim());
    const options = (q.options || []).map(o => sanitize(String(o || '').trim())).filter(Boolean);
    const correctIndex = Number(q.correctIndex);
    if (!prompt) throw new Error(`Question ${i + 1}: prompt required.`);
    if (options.length < 2) throw new Error(`Question ${i + 1}: need at least 2 options.`);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      throw new Error(`Question ${i + 1}: select the correct option.`);
    }
    return { prompt, options, correctIndex };
  });

  const record = scopeToSchool({
    title,
    subject: sanitize(String(data.subject || '').trim()),
    grade: data.grade != null && data.grade !== '' ? Number(data.grade) : null,
    instructions: sanitize(String(data.instructions || '').trim()),
    questions: cleaned,
    published: data.published !== false,
    createdBy: user.id,
    createdByName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.name || user.email || user.role,
    createdAt: new Date().toISOString()
  }, user);

  const saved = await dbPut('quizzes', record);
  await writeAuditLog(user.id, 'quiz_created', { id: saved.id, title, questions: cleaned.length });
  return saved;
}

export async function deleteQuiz(user, id) {
  if (!canManageQuizzes(user)) throw new Error('Not allowed.');
  const existing = await dbGet('quizzes', id);
  if (!existing) throw new Error('Quiz not found.');
  if (user.role !== 'super_admin') assertSameSchool(existing, user);
  if (user.role === 'teacher' && existing.createdBy && existing.createdBy !== user.id) {
    throw new Error('You can only delete quizzes you created.');
  }
  await dbDelete('quizzes', id);
  await writeAuditLog(user.id, 'quiz_deleted', { id });
}

export async function submitQuizAttempt(user, quizId, answers) {
  // answers: { [questionIndex]: optionIndex }
  const quiz = await getQuiz(user, quizId);
  if (!quiz) throw new Error('Quiz not found.');
  if (quiz.published === false && user.role === 'student') throw new Error('This quiz is not published.');

  let studentId = user.studentId || null;
  if (user.role === 'student' && !studentId) {
    throw new Error('Student profile is not linked. Contact the school.');
  }

  const results = (quiz.questions || []).map((q, i) => {
    const chosen = answers[i] != null ? Number(answers[i]) : -1;
    const correct = chosen === q.correctIndex;
    return { index: i, chosen, correctIndex: q.correctIndex, correct };
  });
  const score = results.filter(r => r.correct).length;
  const total = results.length;

  const attempt = scopeToSchool({
    quizId,
    quizTitle: quiz.title,
    studentId,
    userId: user.id,
    studentName: user.name || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email,
    answers,
    results,
    score,
    total,
    percent: total ? Math.round((score / total) * 100) : 0,
    submittedAt: new Date().toISOString()
  }, user);

  const saved = await dbPut('quiz_attempts', attempt);
  await writeAuditLog(user.id, 'quiz_attempt_submitted', { quizId, score, total });
  return saved;
}

export async function listAttemptsForQuiz(user, quizId) {
  if (!canManageQuizzes(user)) throw new Error('Not allowed.');
  const all = await schoolRows('quiz_attempts', user);
  return (all || []).filter(a => a.quizId === quizId)
    .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
}

export { MATERIAL_TYPES };
