import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const migrationsDir = 'migrations';
const migrationNames = readdirSync(migrationsDir).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
const localeMigrationName = '0009_add_dream_submission_locale.sql';
const localeMigration = readFileSync(join(migrationsDir, localeMigrationName), 'utf8');

assert.ok(migrationNames.includes(localeMigrationName), 'locale migration remains in the ordered migration chain');
assert.equal(migrationNames.at(-1), '0011_add_dream_publication_consent.sql', 'publication consent uses the next available number');
assert.match(localeMigration, /ADD COLUMN locale TEXT NOT NULL DEFAULT 'hy'/i);
assert.match(localeMigration, /CHECK\s*\(locale IN \('hy', 'ru', 'en'\)\)/i);
assert.match(localeMigration, /idx_dream_submissions_locale_status_created/i);
assert.doesNotMatch(localeMigration, /answer_locale/i);

function applyMigrations(database, names = migrationNames) {
  for (const name of names) database.exec(readFileSync(join(migrationsDir, name), 'utf8'));
}

function createDatabase() {
  const database = new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys = ON;');
  return database;
}

function insertDream(database, { id, locale, status = 'pending', answerText = null } = {}) {
  const columns = ['id', 'name', 'email', 'dream_text', 'status', 'answer_text', 'created_at', 'updated_at'];
  const values = [id, 'Synthetic visitor', `${id}@example.test`, 'Synthetic dream text with sufficient length.', status, answerText, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'];
  if (locale !== undefined) { columns.push('locale'); values.push(locale); }
  database.prepare(`INSERT INTO dream_submissions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...values);
}

// A clean installation can apply every migration in sequence.
{
  const database = createDatabase();
  applyMigrations(database);
  const columns = database.prepare("PRAGMA table_info('dream_submissions')").all();
  assert.ok(columns.some((column) => column.name === 'locale' && column.notnull === 1 && column.dflt_value === "'hy'"));
  const indexes = database.prepare("PRAGMA index_list('dream_submissions')").all();
  assert.ok(indexes.some((index) => index.name === 'idx_dream_submissions_locale_status_created'));
  insertDream(database, { id: 'fresh-legacy' });
  assert.equal(database.prepare('SELECT locale FROM dream_submissions WHERE id = ?').get('fresh-legacy').locale, 'hy');
  database.close();
}

// An existing HY database retains every stored submission field and relation.
{
  const database = createDatabase();
  applyMigrations(database, migrationNames.filter((name) => name < localeMigrationName));
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, status, answer_text, ai_draft, created_at, updated_at, answered_at, notification_sent_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'legacy-hy', 'Synthetic HY visitor', 'legacy@example.test', 'Synthetic existing HY dream text.', 'answered', 'Synthetic answer.', 'Synthetic draft.',
    '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z', '2026-01-04T00:00:00.000Z', 1, 1,
  );
  database.prepare('INSERT INTO dream_comments (id, dream_id, name, comment_text, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('comment-1', 'legacy-hy', 'Synthetic commenter', 'Synthetic comment.', 'approved', '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z');
  database.prepare('INSERT INTO dream_reactions (id, dream_id, reaction_type, visitor_key, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('reaction-1', 'legacy-hy', 'helpful', 'synthetic-visitor', '2026-01-05T00:00:00.000Z');
  database.prepare('INSERT INTO dream_symbol_links (id, dream_id, symbol_text, post_slug, post_title, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('symbol-1', 'legacy-hy', 'Synthetic symbol', 'synthetic-slug', 'Synthetic title', '2026-01-05T00:00:00.000Z');

  database.exec(localeMigration);
  const row = database.prepare('SELECT id, status, answer_text, ai_draft, created_at, updated_at, answered_at, notification_sent_at, seo_index, featured_home, locale FROM dream_submissions WHERE id = ?').get('legacy-hy');
  assert.deepEqual({ ...row }, {
    id: 'legacy-hy', status: 'answered', answer_text: 'Synthetic answer.', ai_draft: 'Synthetic draft.',
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z', answered_at: '2026-01-03T00:00:00.000Z', notification_sent_at: '2026-01-04T00:00:00.000Z', seo_index: 1, featured_home: 1, locale: 'hy',
  });
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_comments WHERE dream_id = ?').get('legacy-hy').count, 1);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_reactions WHERE dream_id = ?').get('legacy-hy').count, 1);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_symbol_links WHERE dream_id = ?').get('legacy-hy').count, 1);

  insertDream(database, { id: 'legacy-insert' });
  for (const locale of ['hy', 'ru', 'en']) insertDream(database, { id: `new-${locale}`, locale });
  assert.deepEqual(
    database.prepare('SELECT id, locale FROM dream_submissions WHERE id IN (?, ?, ?, ?) ORDER BY id').all('legacy-insert', 'new-hy', 'new-ru', 'new-en').map((entry) => ({ ...entry })),
    [{ id: 'legacy-insert', locale: 'hy' }, { id: 'new-en', locale: 'en' }, { id: 'new-hy', locale: 'hy' }, { id: 'new-ru', locale: 'ru' }],
  );
  assert.throws(() => insertDream(database, { id: 'invalid-locale', locale: 'de' }));
  assert.throws(() => insertDream(database, { id: 'null-locale', locale: null }));
  database.close();
}

// Migration 0011 upgrades an existing database without fabricating publication consent.
{
  const database = createDatabase();
  const consentMigrationName = '0011_add_dream_publication_consent.sql';
  applyMigrations(database, migrationNames.filter((name) => name < consentMigrationName));
  insertDream(database, { id: 'pre-consent', locale: 'hy', status: 'answered', answerText: 'Synthetic answered.' });
  database.exec(readFileSync(join(migrationsDir, consentMigrationName), 'utf8'));
  const row = database.prepare('SELECT id, locale, status, answer_text, dream_text, publication_consent_at, publication_consent_version, publication_consent_revoked_at, public_dream_text FROM dream_submissions WHERE id = ?').get('pre-consent');
  assert.deepEqual({ ...row }, {
    id: 'pre-consent',
    locale: 'hy',
    status: 'answered',
    answer_text: 'Synthetic answered.',
    dream_text: 'Synthetic dream text with sufficient length.',
    publication_consent_at: null,
    publication_consent_version: null,
    publication_consent_revoked_at: null,
    public_dream_text: null,
  });
  const columns = database.prepare("PRAGMA table_info('dream_submissions')").all().map((column) => column.name);
  for (const column of ['publication_consent_at', 'publication_consent_version', 'publication_consent_revoked_at', 'public_dream_text']) {
    assert.ok(columns.includes(column), `migration 0011 must add ${column}`);
  }
  const indexes = database.prepare("PRAGMA index_list('dream_submissions')").all().map((index) => index.name);
  assert.ok(indexes.includes('idx_dream_submissions_publication_consent'));
  database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ? WHERE id = ?')
    .run('2026-12-12T00:00:00.000Z', '2026-12-12', 'pre-consent');
  assert.equal(database.prepare('SELECT publication_consent_at FROM dream_submissions WHERE id = ?').get('pre-consent').publication_consent_at, '2026-12-12T00:00:00.000Z');
  assert.equal(database.prepare('SELECT publication_consent_revoked_at FROM dream_submissions WHERE id = ?').get('pre-consent').publication_consent_revoked_at, null);
  database.close();
}

// Legacy HY rows keep NULL consent and NULL withdrawal after the upgrade.
{
  const database = createDatabase();
  applyMigrations(database);
  insertDream(database, { id: 'legacy-null-consent' });
  assert.equal(database.prepare('SELECT publication_consent_at FROM dream_submissions WHERE id = ?').get('legacy-null-consent').publication_consent_at, null);
  assert.equal(database.prepare('SELECT publication_consent_revoked_at FROM dream_submissions WHERE id = ?').get('legacy-null-consent').publication_consent_revoked_at, null);
  assert.equal(database.prepare('SELECT public_dream_text FROM dream_submissions WHERE id = ?').get('legacy-null-consent').public_dream_text, null);
  database.close();
}

console.log('Dream submission locale migration: fresh schema, HY preservation, legacy insert, locale constraint, relations, index, and 0011 consent upgrade OK');
