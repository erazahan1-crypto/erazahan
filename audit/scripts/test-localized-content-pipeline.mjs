import assert from 'node:assert/strict';
import { loadMediaManifest } from '../../src/lib/content-source/media-manifest.mjs';
import { firstLocalizedContentImage, renderLocalizedContent, validateLocalizedBody } from '../../src/lib/localized-content-pipeline.mjs';

const A = 'efa61838-86c8-56b8-815c-0a38b0a83242';
const B = 'cadd4552-097e-5845-b59e-223c36c82488';
const DRAFT = '01990c84-9c78-7abc-8def-123456789abc';
const ASSET = '019c2a10-4e61-7a32-8c15-2a37bcf94d02';
const UNKNOWN_ASSET = '019c2a10-4e61-7cd9-8d8e-1148b1f55c07';
const index = { knownContentIds: new Set([A, B, DRAFT]), pathsByContentId: new Map([[A, new Map([['hy', '/hy/']])], [B, new Map([['en', '/en/target/'], ['ru', '/ru/outdated/']])]]) };
const mediaIndex = loadMediaManifest();
const render = (content, imageAlts = {}, title) => renderLocalizedContent({ content, imageAlts, locale: 'en', currentContentId: A, contentLinkIndex: index, mediaIndex, title });

assert.match(render(`[safe **label**](content://${B})`), /<a href="\/en\/target\/">safe <strong>label<\/strong><\/a>/);
assert.equal(render(`[draft target](content://${DRAFT})`), '<p>draft target</p>\n');
assert.match(render(`![](asset://${ASSET})`, { [ASSET]: 'Localized <alt>' }), /src="https:\/\/images\.erazahan\.info\/posts\/erazahan-bexer-2\.webp" alt="Localized &lt;alt&gt;"/);
assert.match(render(`![](asset://${ASSET})`, { [ASSET]: '' }), /alt=""/);
for (const [content, imageAlts, code] of [
  [`![](asset://${ASSET})`, {}, 'ASSET_ALT_MISSING'],
  [`![wrong](asset://${ASSET})`, { [ASSET]: 'x' }, 'LOGICAL_REFERENCE_INVALID'],
  [`[self](content://${A})`, {}, 'CONTENT_REFERENCE_SELF'],
  [`[missing](content://11111111-1111-5111-8111-111111111111)`, {}, 'CONTENT_REFERENCE_MISSING'],
  [`![](asset://${UNKNOWN_ASSET})`, { [UNKNOWN_ASSET]: 'x' }, 'ASSET_REFERENCE_MISSING'],
  ['<a href="content://efa61838-86c8-56b8-815c-0a38b0a83242">bad</a>', {}, 'LOGICAL_REFERENCE_NONCANONICAL'],
  [`(asset://${ASSET})`, { [ASSET]: 'x' }, 'LOGICAL_REFERENCE_NONCANONICAL'],
]) assert.throws(() => render(content, imageAlts), (error) => error.code === code);

assert.doesNotThrow(() => validateLocalizedBody({ content: `![](asset://${ASSET}) [draft](content://${DRAFT})`, imageAlts: {}, locale: 'en', currentContentId: A, contentLinkIndex: index, mediaIndex, mode: 'draft' }));
assert.match(render('## Pilot heading\n\nExternal [site](https://example.test) and *emphasis*.'), /<h2>Pilot heading<\/h2>[\s\S]*href="https:\/\/example\.test"[\s\S]*<em>emphasis<\/em>/);

// An exact duplicate leading H1 is dropped and the remaining outline rebases.
const exactDup = render('# Dream Meaning\n\n## Section A\n\n### Subsection', {}, 'Dream Meaning');
assert.equal(exactDup.includes('<h1'), false);
assert.equal(exactDup.includes('Dream Meaning'), false);
assert.match(exactDup, /<h2>Section A<\/h2>/);
assert.match(exactDup, /<h3>Subsection<\/h3>/);

// Duplicate detection folds case and collapses whitespace.
const casedDup = render('#  dream   meaning \n\n## Section', {}, 'DREAM MEANING');
assert.equal(casedDup.includes('<h1'), false);
assert.match(casedDup, /<h2>Section<\/h2>/);

// Duplicate detection decodes HTML entities.
const entityDup = render('# Dream & Meaning\n\n## Section', {}, 'Dream & Meaning');
assert.equal(entityDup.includes('<h1'), false);
assert.match(entityDup, /<h2>Section<\/h2>/);

// A standalone leading H1 (not the title) is preserved as H2, with nested
// headings keeping their relative depth.
const standalone = render('# Standalone Section\n\n## Sub\n\n### Deep', {}, 'Different Title');
assert.equal(standalone.includes('<h1'), false);
assert.match(standalone, /<h2>Standalone Section<\/h2>/);
assert.match(standalone, /<h3>Sub<\/h3>/);
assert.match(standalone, /<h4>Deep<\/h4>/);

// Without a title the leading H1 is preserved (demoted), never silently removed.
const noTitle = render('# Standalone Section\n\n## Sub', {});
assert.equal(noTitle.includes('<h1'), false);
assert.match(noTitle, /<h2>Standalone Section<\/h2>/);
assert.match(noTitle, /<h3>Sub<\/h3>/);

// Nested H2/H3 without any H1 stay untouched.
const noH1 = render('## First\n\n## Second\n\n### Nested');
assert.equal(noH1.includes('<h1'), false);
assert.match(noH1, /<h2>First<\/h2>[\s\S]*<h2>Second<\/h2>[\s\S]*<h3>Nested<\/h3>/);

// Authored `###` sections after a dropped title are promoted to sibling <h2>.
const flatSections = render('# Dream Meaning\n\n### First\n\n### Second', {}, 'Dream Meaning');
assert.equal(flatSections.includes('<h1'), false);
assert.match(flatSections, /<h2>First<\/h2>/);
assert.match(flatSections, /<h2>Second<\/h2>/);

// A leading image does not confuse the duplicate-title detection.
const imageThenTitle = render(`![](asset://${ASSET})\n\n# Dream Meaning\n\n### Section`, { [ASSET]: 'cover' }, 'Dream Meaning');
assert.equal(imageThenTitle.includes('<h1'), false);
assert.match(imageThenTitle, /<h2>Section<\/h2>/);

// The first embedded image (document order) becomes the article image.
assert.equal(firstLocalizedContentImage({ content: `## Intro\n\n![](asset://${ASSET})\n\nbody`, mediaIndex }), 'https://images.erazahan.info/posts/erazahan-bexer-2.webp');
assert.equal(firstLocalizedContentImage({ content: '## Intro\n\nbody', mediaIndex }), null);
console.log('LOCALIZED CONTENT PIPELINE PASS');
