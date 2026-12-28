import '../tests/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateClassMarksCSV } from '../www/modules/reports.js';

test('class marks CSV exports the learner Grade, not the stream stored in class', async () => {
  let savedCsv = '';
  const previousElectronApi = globalThis.electronAPI;
  globalThis.electronAPI = {
    isElectron: true,
    async saveFile(bytes) {
      savedCsv = new TextDecoder().decode(bytes);
      return true;
    }
  };

  try {
    const csv = await generateClassMarksCSV(
      'Grade 8 East',
      'Term 1',
      [{
        id: 'grade-export-student',
        admNo: 'G-001',
        firstName: 'Jane',
        lastName: 'Learner',
        grade: 8,
        class: 'East'
      }],
      { 'grade-export-student': [] }
    );
    assert.equal(csv, savedCsv);
    const [header, row] = csv.split(/\r?\n/);
    assert.equal(header.split(',')[2], 'Grade');
    assert.equal(row.split(',')[2], '8');
    assert.ok(!row.includes('East'));
  } finally {
    if (previousElectronApi === undefined) delete globalThis.electronAPI;
    else globalThis.electronAPI = previousElectronApi;
  }
});
