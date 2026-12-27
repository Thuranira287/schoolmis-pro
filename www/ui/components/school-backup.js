import { exportAllData, importAllData } from '../../core/db.js';
import { showToast } from '../components.js';

const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

export function renderSchoolBackupTools(host, user, schoolId) {
  if (!['admin', 'super_admin'].includes(user?.role) || !schoolId) return;

  const card = document.createElement('section');
  card.className = 'settings-card';
  card.innerHTML = `
    <h3>School Data Backup & Restore</h3>
    <p class="hint">Download a portable backup of this school's operational records and configuration. Restore replaces matching records; it does not delete records that are absent from the backup. Maximum restore file size: 25 MB.</p>
    <div class="settings-fields">
      <button type="button" class="btn-secondary" data-school-backup-export>Download school backup</button>
      <label>
        <span class="field-label">Choose a backup file (.json)</span>
        <input type="file" accept=".json,application/json" data-school-backup-file />
      </label>
      <button type="button" class="btn-primary" data-school-backup-restore disabled>Validate and restore backup</button>
    </div>
    <p class="hint" data-school-backup-status aria-live="polite">Backups are limited to the selected school. User passwords, platform accounts, licences and global audit logs are excluded.</p>
  `;

  const exportButton = card.querySelector('[data-school-backup-export]');
  const fileInput = card.querySelector('[data-school-backup-file]');
  const restoreButton = card.querySelector('[data-school-backup-restore]');
  const status = card.querySelector('[data-school-backup-status]');

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0] || null;
    restoreButton.disabled = !file;
    if (!file) {
      status.textContent = 'Select a JSON backup file to continue.';
      return;
    }
    status.textContent = file.size > MAX_BACKUP_BYTES
      ? 'This file exceeds the 25 MB restore limit.'
      : `Selected: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB). The file will be validated before any records are written.`;
    restoreButton.disabled = file.size > MAX_BACKUP_BYTES;
  });

  exportButton.addEventListener('click', async () => {
    exportButton.disabled = true;
    try {
      const json = await exportAllData(schoolId);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `school-backup-${String(schoolId).replace(/[^a-zA-Z0-9_-]/g, '_')}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'Backup generated. Store it securely outside this device.';
      showToast('School backup downloaded.', 'success');
    } catch (error) {
      status.textContent = error?.message || 'Backup could not be generated.';
      showToast(status.textContent, 'danger');
    } finally {
      exportButton.disabled = false;
    }
  });

  restoreButton.addEventListener('click', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      showToast('Backup exceeds the 25 MB restore limit.', 'warning');
      return;
    }
    if (!confirm(`Restore records from "${file.name}" into this school? Matching records may be replaced. Export a fresh backup first. This action cannot be automatically undone.`)) return;

    restoreButton.disabled = true;
    exportButton.disabled = true;
    status.textContent = 'Validating backup and preparing an atomic restore...';
    try {
      const json = await file.text();
      const result = await importAllData(json, schoolId);
      status.textContent = `Restore completed: ${result.imported} record(s) imported for this school.`;
      showToast(`Backup restored: ${result.imported} record(s).`, 'success');
      fileInput.value = '';
    } catch (error) {
      status.textContent = error?.message || 'Restore failed. No partial restore was committed.';
      showToast(status.textContent, 'danger');
    } finally {
      restoreButton.disabled = !fileInput.files?.length;
      exportButton.disabled = false;
    }
  });

  host.appendChild(card);
}
