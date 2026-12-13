import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { onRequestGet as publishedDreams } from '../functions/api/published-dreams.ts';
import { onRequestGet as dreamDetail } from '../functions/chgtnvac-erazner/[id].ts';
import { onRequestGet as getComments, onRequestPost as postComment } from '../functions/api/dream-comments.ts';
import { onRequestGet as getReactions, onRequestPost as postReaction } from '../functions/api/dream-reactions.ts';

const database = new DatabaseSync(':memory:');
for (const name of readdirSync('migrations').filter((entry) => /^\d{4}_.+\.sql$/.test(entry)).sort()) {
  database.exec(readFileSync(`migrations/${name}`, 'utf8'));
}

const now = '2026-12-12T12:00:00.000Z';
const insertDream = ({ id, locale = 'hy', status = 'answered', featured = 0, answer = 'Synthetic public answer.' }) => {
  database.prepare(`
    INSERT INTO dream_submissions
      (id, name, email, dream_text, locale, status, answer_text, ai_draft, created_at, updated_at, answered_at, seo_index, featured_home)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    `Visitor ${id}`,
    `${id}@private.example.test`,
    `Synthetic dream text for ${id}.`,
    locale,
    status,
    answer,
    `PRIVATE_AI_DRAFT_${id}`,
    now,
    now,
    status === 'answered' ? now : null,
    featured,
  );
};

insertDream({ id: 'hy-public', featured: 1 });
insertDream({ id: 'hy-revoked', featured: 1 });
insertDream({ id: 'hy-pending', status: 'pending', featured: 1 });
insertDream({ id: 'hy-rejected', status: 'rejected', featured: 1 });
insertDream({ id: 'ru-public', locale: 'ru', featured: 1 });
insertDream({ id: 'en-public', locale: 'en', featured: 1 });
insertDream({ id: 'ru-pending', locale: 'ru', status: 'pending' });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ?, publication_consent_revoked_at = ? WHERE id = ?')
  .run(now, '2026-12-12', now, 'hy-revoked');

// A redacted public snapshot must replace the original text in HTML, API, and SEO metadata.
database.prepare('UPDATE dream_submissions SET public_dream_text = ? WHERE id = ?')
  .run('REDACTED_PUBLIC_TEXT_hy-public', 'hy-public');
insertDream({ id: 'hy-unpublished', featured: 1 });
database.prepare('UPDATE dream_submissions SET publication_consent_at = ?, publication_consent_version = ?, publication_consent_revoked_at = ? WHERE id = ?')
  .run(now, '2026-12-12', now, 'hy-unpublished');

database.prepare("INSERT INTO dream_comments (id, dream_id, name, comment_text, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'approved', ?, ?)")
  .run('hy-comment', 'hy-public', 'HY commenter', 'HY approved comment', now, now);
database.prepare("INSERT INTO dream_comments (id, dream_id, name, comment_text, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'approved', ?, ?)")
  .run('ru-comment', 'ru-public', 'RU commenter', 'RU private comment', now, now);
database.prepare('INSERT INTO dream_reactions (id, dream_id, reaction_type, visitor_key, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('hy-reaction', 'hy-public', 'helpful', '11111111-1111-4111-8111-111111111111', now);
database.prepare('INSERT INTO dream_reactions (id, dream_id, reaction_type, visitor_key, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('ru-reaction', 'ru-public', 'helpful', '22222222-2222-4222-8222-222222222222', now);

const env = {
  DREAMS_DB: {
    prepare(query) {
      let values = [];
      const statement = {
        bind(...nextValues) { values = nextValues; return statement; },
        all: async () => ({ results: database.prepare(query).all(...values) }),
        first: async () => database.prepare(query).get(...values) ?? null,
        run: async () => {
          const result = database.prepare(query).run(...values);
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
  },
  ASSETS: {
    async fetch() {
      return new Response('<!doctype html><html><head><title>Base</title><meta name="description" content="base" /><link rel="canonical" href="https://erazahan.info/" /></head><body><main class="flex-1">Base</main></body></html>', { status: 200 });
    },
  },
};

const request = (path, options = {}) => new Request(`https://erazahan.info${path}`, options);
const json = async (response) => ({ response, body: await response.json() });

let result = await json(await publishedDreams({ request: request('/api/published-dreams'), env }));
assert.equal(result.response.status, 200);
assert.deepEqual(result.body.dreams.map((dream) => dream.id), ['hy-public']);
assert.doesNotMatch(JSON.stringify(result.body), /private\.example\.test|PRIVATE_AI_DRAFT|notification_sent_at/i);
assert.match(JSON.stringify(result.body.dreams), /REDACTED_PUBLIC_TEXT_hy-public/);
assert.doesNotMatch(JSON.stringify(result.body.dreams), /Synthetic dream text for hy-public/, 'the public API must expose only the redacted snapshot');

result = await json(await publishedDreams({ request: request('/api/published-dreams?featured=home'), env }));
assert.equal(result.response.status, 200);
assert.equal(result.body.dreams.length, 1);
assert.equal(result.body.dreams[0].url, '/chgtnvac-erazner/hy-public/');

for (const locale of ['ru', 'en', 'de', 'HY']) {
  result = await json(await publishedDreams({ request: request(`/api/published-dreams?locale=${locale}`), env }));
  assert.equal(result.response.status, 404, locale);
  assert.equal(result.body.ok, false);
}

let detail = await dreamDetail({ request: request('/chgtnvac-erazner/hy-public/'), env, params: { id: 'hy-public' } });
assert.equal(detail.status, 200);
const detailHtml = await detail.text();
assert.match(detailHtml, /REDACTED_PUBLIC_TEXT_hy-public/);
assert.doesNotMatch(detailHtml, /Synthetic dream text for hy-public/, 'the original text must not leak into the public page');
assert.doesNotMatch(detailHtml, /private\.example\.test|PRIVATE_AI_DRAFT|notification_sent_at/i);
const headStart = detailHtml.indexOf('<head');
const headEnd = detailHtml.indexOf('</head');
assert.ok(headStart !== -1 && headEnd !== -1, 'the rendered page must keep a head section');
const seoMetadata = detailHtml.slice(headStart, headEnd);
assert.match(seoMetadata, /REDACTED_PUBLIC_TEXT_hy-public/);
assert.doesNotMatch(seoMetadata, /Synthetic dream text for hy-public/, 'the original text must not leak into SEO metadata');
const titleText = seoMetadata.slice(seoMetadata.indexOf('<title'), seoMetadata.indexOf('</title'));
assert.match(titleText, /REDACTED_PUBLIC_TEXT_hy-public/);
assert.doesNotMatch(titleText, /Synthetic dream text for hy-public/);
const descriptionMarker = 'name="description" content="';
const descriptionStart = seoMetadata.indexOf(descriptionMarker);
assert.ok(descriptionStart !== -1);
const descriptionContent = seoMetadata.slice(descriptionStart + descriptionMarker.length).split('"')[0];
assert.match(descriptionContent, /REDACTED_PUBLIC_TEXT_hy-public/);
assert.doesNotMatch(descriptionContent, /Synthetic dream text for hy-public/);
assert.match(seoMetadata, /rel="canonical" href="https:\/\/erazahan\.info\/chgtnvac-erazner\/hy-public\/"/);
for (const id of ['ru-public', 'en-public', 'hy-pending', 'hy-rejected', 'hy-revoked', 'hy-unpublished', "hy-public' OR 1=1 --"]) {
  detail = await dreamDetail({ request: request(`/chgtnvac-erazner/${encodeURIComponent(id)}/`), env, params: { id } });
  assert.equal(detail.status, 404, id);
}

result = await json(await getComments({ request: request('/api/dream-comments?dream_id=hy-public'), env }));
assert.equal(result.response.status, 200);
assert.deepEqual(result.body.comments.map((comment) => comment.comment_text), ['HY approved comment']);
for (const id of ['ru-public', 'en-public', 'hy-pending', 'hy-rejected', 'hy-unpublished']) {
  result = await json(await getComments({ request: request(`/api/dream-comments?dream_id=${id}`), env }));
  assert.equal(result.response.status, 404, `comments ${id}`);
}

const postJson = (path, body) => request(path, {
  method: 'POST',
  headers: { origin: 'https://erazahan.info', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
result = await json(await postComment({ request: postJson('/api/dream-comments', { dream_id: 'ru-public', comment_text: 'No public RU comment', website: '' }), env }));
assert.equal(result.response.status, 404);
assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_comments WHERE dream_id = ?').get('ru-public').count, 1);

const visitorKey = '33333333-3333-4333-8333-333333333333';
result = await json(await getReactions({ request: request(`/api/dream-reactions?dream_id=hy-public&visitor_key=${visitorKey}`), env }));
assert.equal(result.response.status, 200);
assert.equal(result.body.counts.helpful, 1);
for (const id of ['ru-public', 'en-public', 'hy-pending', 'hy-rejected', 'hy-unpublished']) {
  result = await json(await getReactions({ request: request(`/api/dream-reactions?dream_id=${id}`), env }));
  assert.equal(result.response.status, 404, `reactions ${id}`);
}
result = await json(await postReaction({ request: postJson('/api/dream-reactions', { dream_id: 'ru-public', reaction_type: 'helpful', visitor_key: visitorKey }), env }));
assert.equal(result.response.status, 404);
assert.equal(database.prepare('SELECT COUNT(*) AS count FROM dream_reactions WHERE dream_id = ?').get('ru-public').count, 1);

result = await json(await getComments({ request: request("/api/dream-comments?dream_id=hy-public'%20OR%201=1--"), env }));
assert.equal(result.response.status, 400);
result = await json(await getReactions({ request: request('/api/dream-reactions?dream_id=hy-public%27%20OR%201=1--'), env }));
assert.equal(result.response.status, 400);

database.close();
console.log('Public dream locale isolation: HY-only list/detail/featured, related-data parent checks, private-field protection, and injection guards OK');
