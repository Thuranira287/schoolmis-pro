import * as sba from '../modules/sba.js';
import { hasPermission } from '../core/rbac.js';
import { renderTable, statCard, openModal, showToast } from './components.js';
import { el, note, fail, button, field, selectOf, dateText } from './sba-common.js';

const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', done: 'Done' };
const STATUS_OPTIONS = [['open', 'Open'], ['in_progress', 'In progress'], ['done', 'Done']];
const FILTER_OPTIONS = [['', 'All follow-ups'], ...STATUS_OPTIONS];
const NEXT_STEP_LIMIT = 300;

function nextStepField(value = '') {
  return el('textarea', {
    rows: '3',
    required: true,
    maxlength: String(NEXT_STEP_LIMIT),
    'aria-label': 'Next step',
    placeholder: 'What will happen next for this learner?',
    text: value
  });
}

function dueDateInput(value = '') {
  return el('input', { type: 'date', value, 'aria-label': 'Due date' });
}

export async function followUpsView(ctx) {
  const data = await sba.followUpOverview(ctx.user, ctx.scope);
  const canCreate = hasPermission(ctx.user, 'sba', 'create');
  const canEdit = hasPermission(ctx.user, 'sba', 'edit');
  const countOf = status => data.followUps.filter(item => item.status === status).length;

  function openNewFollowUp(suggestion) {
    const nextStep = nextStepField();
    const due = dueDateInput();
    const save = el('button', { type: 'submit', text: 'Open follow-up' });
    let overlay;
    const form = el('form', {
      class: 'sba-confirm',
      onsubmit: async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await sba.openFollowUp(ctx.user, {
            studentId: suggestion.studentId,
            reasons: suggestion.reasons,
            nextStep: nextStep.value,
            dueDate: due.value || null
          }, ctx.scope);
          overlay.remove();
          showToast('Follow-up opened', 'success');
          ctx.reload();
        } catch (error) {
          fail(error);
          save.disabled = false;
        }
      }
    },
      el('p', { text: `${suggestion.learnerName} · ${suggestion.knecNumber || 'no KNEC number'}` }),
      el('p', { class: 'hint', text: `Why: ${suggestion.reasons.join('; ')}` }),
      field('Next step', nextStep),
      field('Due date (optional)', due),
      el('div', { class: 'sba-actions' }, save, button('Cancel', () => overlay.remove(), { quiet: true })));
    overlay = openModal({ title: 'Open a follow-up', bodyEl: form });
  }

  function updateFollowUp(item) {
    const status = selectOf(STATUS_OPTIONS, item.status);
    status.setAttribute('aria-label', 'Status');
    const nextStep = nextStepField(item.nextStep);
    const due = dueDateInput(item.dueDate || '');
    const save = el('button', { type: 'submit', text: 'Save follow-up' });
    let overlay;
    const form = el('form', {
      class: 'sba-confirm',
      onsubmit: async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await sba.updateFollowUp(ctx.user, item.id, {
            status: status.value,
            nextStep: nextStep.value,
            dueDate: due.value || null
          }, ctx.scope);
          overlay.remove();
          showToast('Follow-up saved', 'success');
          ctx.reload();
        } catch (error) {
          fail(error);
          save.disabled = false;
        }
      }
    },
      el('p', { text: `${item.learnerName} · ${item.knecNumber || 'no KNEC number'}` }),
      item.reasons.length ? el('p', { class: 'hint', text: `Why: ${item.reasons.join('; ')}` }) : null,
      field('Status', status),
      field('Next step', nextStep),
      field('Due date (optional)', due),
      el('div', { class: 'sba-actions' }, save, button('Cancel', () => overlay.remove(), { quiet: true })));
    overlay = openModal({ title: `Follow-up: ${item.learnerName}`, bodyEl: form });
  }

  const filter = selectOf(FILTER_OPTIONS);
  filter.setAttribute('aria-label', 'Show follow-ups with this status');
  const listHost = el('div', { class: 'table-scroll' });
  const drawList = () => {
    const shown = data.followUps.filter(item => !filter.value || item.status === filter.value);
    listHost.replaceChildren(shown.length
      ? renderTable([
        { label: 'Learner', render: item => item.learnerName },
        { label: 'KNEC No', render: item => item.knecNumber || 'Not recorded' },
        { label: 'Class', render: item => item.studentClass || '—' },
        { label: 'Status', render: item => STATUS_LABEL[item.status] || item.status },
        { label: 'Next step', render: item => item.nextStep },
        { label: 'Due', render: item => item.dueDate || '—' },
        { label: 'Opened', render: item => dateText(item.openedAt) },
        { label: 'Why', render: item => item.reasons.join('; ') || '—' },
        { label: '', render: item => canEdit ? button('Update', () => updateFollowUp(item), { quiet: true }) : '' }
      ], shown)
      : note(data.followUps.length ? 'No follow-ups match this filter.' : 'No follow-ups are open yet. Open one from a suggestion below.'));
  };
  filter.onchange = drawList;
  drawList();

  return el('div', { class: 'sba-view-inner' },
    note('A follow-up records what the school will do for a learner. Suggestions come from the results: an incomplete result, or a result in the lowest configured band. They are prompts for a teacher, not a judgement.'),
    el('div', { class: 'sba-grid' },
      statCard('Open', countOf('open')),
      statCard('In progress', countOf('in_progress')),
      statCard('Done', countOf('done')),
      statCard('Suggested', data.suggestions.length)),
    el('div', { class: 'sba-panel' },
      el('h3', { text: 'Suggested from results' }),
      data.suggestions.length
        ? el('div', { class: 'table-scroll' }, renderTable([
          { label: 'Learner', render: item => item.learnerName },
          { label: 'KNEC No', render: item => item.knecNumber || 'Not recorded' },
          { label: 'Why to check', render: item => item.reasons.join('; ') },
          { label: '', render: item => canCreate ? button('Open follow-up', () => openNewFollowUp(item)) : '' }
        ], data.suggestions))
        : note('No learners need a follow-up check in these results.')),
    el('div', { class: 'sba-panel' },
      el('h3', { text: 'Follow-ups' }),
      el('div', { class: 'sba-toolbar' }, filter),
      listHost));
}
