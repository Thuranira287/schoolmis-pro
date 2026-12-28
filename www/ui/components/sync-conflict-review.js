import { apiFetch } from '../../sync/postgres-client.js';
import { fullSync, persistPulledRecords, prepareRemoteRecord } from '../../sync/postgres-sync.js';

function pretty(value) {
  return JSON.stringify(value, null, 2);
}

export function renderSyncConflictReview(page, user) {
  if (!user?.schoolId) return null;

  const section = document.createElement('section');
  section.className = 'settings-card sync-conflict-review';
  section.innerHTML = `
    <div class="settings-card-header">
      <div>
        <h3>Sync Conflicts</h3>
        <p class="hint">Review competing offline and cloud edits before either version is discarded.</p>
      </div>
      <button class="btn-secondary" type="button" data-refresh-conflicts>Refresh</button>
    </div>
    <p class="hint" data-conflict-status>Conflict list has not been loaded.</p>
    <div data-conflict-list></div>
  `;

  const status = section.querySelector('[data-conflict-status]');
  const list = section.querySelector('[data-conflict-list]');
  const refreshButton = section.querySelector('[data-refresh-conflicts]');

  async function resolve(conflict, resolution, mergedRecord = null, button = null) {
    if (button) button.disabled = true;
    try {
      const result = await apiFetch(`/sync/conflicts/${encodeURIComponent(conflict.id)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolution, ...(mergedRecord ? { mergedRecord } : {}) })
      });
      if (result.record) {
        const canonical = await prepareRemoteRecord(conflict.store, result.record, user.schoolId);
        await persistPulledRecords(conflict.store, [canonical]);
      }
      const syncResult = await fullSync();
      status.textContent = syncResult.status === 'conflicts'
        ? 'This conflict was resolved. Other conflicts still need review.'
        : 'Conflict resolved and local/cloud records reconciled.';
      await loadConflicts();
    } catch (error) {
      status.textContent = error?.message || 'Unable to resolve this conflict. Refresh and try again.';
      if (button) button.disabled = false;
    }
  }

  function renderConflict(conflict) {
    const card = document.createElement('article');
    card.className = 'settings-subcard';
    const heading = document.createElement('h4');
    heading.textContent = `${conflict.store} · ${conflict.recordId}`;
    const meta = document.createElement('p');
    meta.className = 'hint';
    meta.textContent = `Created ${new Date(conflict.createdAt).toLocaleString()} · Device ${conflict.deviceId} · Base revision ${conflict.baseSyncVersion} · Cloud revision ${conflict.currentSyncVersion}`;

    const comparison = document.createElement('div');
    comparison.className = 'sync-conflict-comparison';
    for (const [label, value] of [['Current cloud version', conflict.current], ['Incoming offline version', conflict.incoming]]) {
      const pane = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = label;
      const pre = document.createElement('pre');
      pre.textContent = pretty(value);
      pane.append(title, pre);
      comparison.appendChild(pane);
    }

    if (!['admin'].includes(user.role)) {
      card.append(heading, meta, comparison);
      return card;
    }

    const mergeLabel = document.createElement('label');
    mergeLabel.className = 'field-label';
    mergeLabel.textContent = 'Merged record (JSON)';
    const editor = document.createElement('textarea');
    editor.rows = 10;
    editor.spellcheck = false;
    editor.value = pretty(conflict.incoming);
    editor.className = 'sync-conflict-editor';
    mergeLabel.appendChild(editor);

    const actions = document.createElement('div');
    actions.className = 'settings-actions';
    const keepCloud = document.createElement('button');
    keepCloud.type = 'button';
    keepCloud.className = 'btn-secondary';
    keepCloud.textContent = 'Keep cloud version';
    keepCloud.addEventListener('click', () => resolve(conflict, 'keep_current', null, keepCloud));

    const keepOffline = document.createElement('button');
    keepOffline.type = 'button';
    keepOffline.className = 'btn-secondary';
    keepOffline.textContent = 'Keep offline version';
    keepOffline.addEventListener('click', () => resolve(conflict, 'keep_incoming', null, keepOffline));

    const merge = document.createElement('button');
    merge.type = 'button';
    merge.className = 'btn-primary';
    merge.textContent = 'Save merged version';
    merge.addEventListener('click', () => {
      try {
        const parsed = JSON.parse(editor.value);
        resolve(conflict, 'merged', parsed, merge);
      } catch {
        status.textContent = 'The merged record is not valid JSON.';
      }
    });

    actions.append(keepCloud, keepOffline, merge);
    card.append(heading, meta, comparison, mergeLabel, actions);
    return card;
  }

  async function loadConflicts() {
    refreshButton.disabled = true;
    status.textContent = 'Loading pending conflicts…';
    try {
      const response = await apiFetch('/sync/conflicts?limit=100');
      const conflicts = Array.isArray(response.conflicts) ? response.conflicts : [];
      list.replaceChildren();
      if (!conflicts.length) {
        status.textContent = 'No pending synchronization conflicts.';
      } else {
        status.textContent = `${conflicts.length} pending conflict(s). Resolve each before normal synchronization can continue.`;
        for (const conflict of conflicts) list.appendChild(renderConflict(conflict));
      }
    } catch (error) {
      status.textContent = error?.message || 'Unable to load sync conflicts.';
    } finally {
      refreshButton.disabled = false;
    }
  }

  refreshButton.addEventListener('click', loadConflicts);
  page.appendChild(section);
  loadConflicts();
  return section;
}
