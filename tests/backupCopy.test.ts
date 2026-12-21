import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupError, type BackupErrorCode } from '../src/backupFormat.ts';
import { copy, createErrorMessage, openErrorMessage, UNCHANGED } from '../src/backupCopy.ts';

const codes: BackupErrorCode[] = ['not-a-backup', 'truncated', 'too-large', 'unsupported-version', 'unsupported-algorithm', 'bad-parameters', 'wrong-passphrase-or-damaged', 'weak-passphrase', 'invalid-contents', 'newer-records'];

test('every open-stage error maps to plain copy that says records are unchanged', () => {
  for (const c of codes) {
    const m = openErrorMessage(new BackupError(c, 'internal detail XYZ'));
    assert.ok(m.endsWith(UNCHANGED), c);
    assert.ok(!m.includes('XYZ'), `${c} leaks internal message`);
  }
  assert.ok(openErrorMessage(new Error('native stack trace')).endsWith(UNCHANGED));
  assert.ok(!openErrorMessage(new Error('native stack trace')).includes('stack'));
});

test('authentication failure stays generic (C4: no wrong-passphrase vs tamper distinction)', () => {
  const m = openErrorMessage(new BackupError('wrong-passphrase-or-damaged', ''));
  assert.match(m, /Check the passphrase or choose another backup file/);
  assert.doesNotMatch(m, /tamper|corrupt|wrong passphrase/i);
});

test('create errors: weak passphrase states the real rule; others do not leak detail', () => {
  assert.equal(createErrorMessage(new BackupError('weak-passphrase', '')), copy.tooShort);
  assert.match(copy.tooShort, /at least 12 characters/);
  assert.doesNotMatch(createErrorMessage(new Error('SQLITE_BUSY at line 3')), /SQLITE/);
});

test('restore summary and per-module warnings follow the record version (C10)', async () => {
  const { compatibilityWarnings, containsSummary } = await import('../src/backupCopy.ts');
  const c = { preferences: 1, calendarEvents: 1, libraryEntries: 2, libraryTags: 1, wiltglassSettings: 0, wiltglassPresets: 3 };
  assert.equal(containsSummary(c, 4), 'dashboard layout, 1 calendar event, 2 library entries, 1 tag, Wiltglass: default instrument settings, 3 saved presets');
  assert.equal(containsSummary(c, 1), 'dashboard layout');
  assert.equal(compatibilityWarnings(7).length, 0);
  assert.equal(compatibilityWarnings(6).length, 1);
  assert.match(compatibilityWarnings(6)[0]!, /collection/);
  assert.equal(compatibilityWarnings(5).length, 2);
  assert.match(compatibilityWarnings(5)[0]!, /playlists/);
  assert.equal(compatibilityWarnings(4).length, 3);
  assert.equal(compatibilityWarnings(3).length, 4);
  assert.match(compatibilityWarnings(3)[0]!, /Wiltglass presets/);
  assert.match(compatibilityWarnings(4)[0]!, /Blighted Seed/);
  assert.equal(compatibilityWarnings(1).length, 6);
});
