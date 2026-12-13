import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import {
  parseLogicalAssetReference,
  parseLogicalContentReference,
  resolveLogicalContentReference,
  imageAltState,
} from './content-schema/logical-references.mjs';
import { resolveLogicalAssetReference } from './content-source/media-manifest-contract.mjs';

export class LocalizedContentValidationError extends Error {
  constructor(code, message) { super(message); this.name = 'LocalizedContentValidationError'; this.code = code; }
}
const fail = (code, message) => { throw new LocalizedContentValidationError(code, message); };
const reservedInHtml = /\b(?:href|src)\s*=\s*(['"]?)\s*(?:content|asset):/i;
const reservedLogicalScheme = /\b(?:content|asset):\/\//i;

function visit(tokens, visitor) {
  for (const token of tokens ?? []) {
    visitor(token);
    for (const value of Object.values(token)) if (Array.isArray(value)) visit(value, visitor);
  }
}

function logicalTokens(content) {
  if (typeof content !== 'string') fail('BODY_INVALID', 'Localized content must be a string');
  const tokens = marked.lexer(content, { gfm: true, breaks: false });
  visit(tokens, (token) => {
    if (token.type === 'html' && reservedInHtml.test(token.raw)) {
      fail('LOGICAL_REFERENCE_NONCANONICAL', 'Reserved content:// and asset:// schemes must use Markdown links or images');
    }
    // `marked` leaves a bare reserved scheme in a text token. Reject it during
    // draft/publish validation, rather than letting it reach the renderer's
    // final HTML defense as visible text.
    if (token.type === 'text' && reservedLogicalScheme.test(token.text)) {
      fail('LOGICAL_REFERENCE_NONCANONICAL', 'Reserved content:// and asset:// schemes must use Markdown links or images');
    }
  });
  return tokens;
}

export function listLocalizedAssetIds(content) {
  const assetIds = new Set();
  const tokens = logicalTokens(content);
  visit(tokens, (token) => {
    if (token.type !== 'image') return;
    const logical = parseLogicalAssetReference(token.href, token.text);
    if (logical) assetIds.add(logical.asset_id);
  });
  return Object.freeze([...assetIds].sort((left, right) => left.localeCompare(right, 'en')));
}

// Pure validation shared by draft/publish callers. Context indexes are passed
// explicitly, avoiding hidden global caches and repeated store scans.
export function validateLocalizedBody({ content, imageAlts, locale, currentContentId = null, contentLinkIndex, mediaIndex, mode = 'draft' }) {
  if (!['ru', 'en'].includes(locale)) fail('LOCALE_UNSUPPORTED', 'Localized body validation supports ru and en');
  if (!contentLinkIndex?.knownContentIds || !mediaIndex?.assetsById) fail('VALIDATION_CONTEXT_INVALID', 'Logical reference indexes are required');
  const references = [];
  const tokens = logicalTokens(content);
  visit(tokens, (token) => {
    try {
      if (token.type === 'link') {
        const logical = parseLogicalContentReference(token.href);
        if (!logical) return;
        if (!contentLinkIndex.knownContentIds.has(logical.content_id)) fail('CONTENT_REFERENCE_MISSING', `Referenced content_id does not exist: ${logical.content_id}`);
        if (mode === 'publish' && logical.content_id === currentContentId) fail('CONTENT_REFERENCE_SELF', 'Published localized content cannot link to itself');
        references.push({ kind: 'content', content_id: logical.content_id });
      }
      if (token.type === 'image') {
        const logical = parseLogicalAssetReference(token.href, token.text);
        if (!logical) return;
        if (!resolveLogicalAssetReference(mediaIndex, logical.asset_id)) fail('ASSET_REFERENCE_MISSING', `Referenced asset_id does not exist: ${logical.asset_id}`);
        const alt = imageAltState(imageAlts, logical.asset_id);
        if (mode === 'publish' && !alt.supplied) fail('ASSET_ALT_MISSING', `Published asset requires image_alts[${logical.asset_id}]`);
        references.push({ kind: 'asset', asset_id: logical.asset_id });
      }
    } catch (error) {
      if (error instanceof LocalizedContentValidationError) throw error;
      fail('LOGICAL_REFERENCE_INVALID', error instanceof Error ? error.message : String(error));
    }
  });
  return Object.freeze({ tokens, references: Object.freeze(references) });
}

const allowedTags = ['p', 'br', 'strong', 'em', 'b', 'i', 'h1', 'h2', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'blockquote', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'span', 'article', 'header', 'aside', 'nav', 'cite', 'hr', 'pre', 'mark', 'img', 'code'];
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function sanitizeLocalizedHtml(html) {
  return sanitizeHtml(html, {
    allowedTags,
    allowedAttributes: { '*': ['class', 'id', 'role', 'aria-*'], a: ['href', 'title', 'target', 'rel'], img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'], blockquote: ['cite'], th: ['colspan', 'rowspan', 'scope', 'align'], td: ['colspan', 'rowspan', 'align'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'], allowedSchemesByTag: { img: ['http', 'https'] }, allowProtocolRelative: false,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'iframe', 'object', 'embed'],
  });
}

// Entity decoding mirrors the renderer's escape behaviour so a heading whose
// text merely differs from the article title by HTML entities still matches.
const NAMED_HTML_ENTITIES = Object.freeze({
  amp: '&', apos: "'", gt: '>', hellip: '…', laquo: '«', lt: '<',
  mdash: '—', nbsp: ' ', ndash: '–', quot: '"', raquo: '»', shy: '',
});

function decodeHtmlEntities(value) {
  return String(value).replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z][\da-z]+));/gi, (entity, decimal, hex, named) => {
    if (decimal || hex) {
      const codePoint = Number.parseInt(decimal || hex, decimal ? 10 : 16);
      if (Number.isSafeInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        try { return String.fromCodePoint(codePoint); } catch { return entity; }
      }
      return entity;
    }
    return NAMED_HTML_ENTITIES[String(named).toLowerCase()] ?? entity;
  });
}

// Safe normalization only: strip inline markup, decode entities, collapse
// whitespace, trim, and fold case. No fuzzy or semantic comparison is used.
function normalizeHeadingText(value) {
  return decodeHtmlEntities(String(value).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim().toLowerCase();
}

function isDuplicateTitleHeading(inner, title) {
  if (typeof title !== 'string' || !title.trim()) return false;
  return normalizeHeadingText(inner) === normalizeHeadingText(title);
}

// The article template already renders the single authoritative <h1> from the
// published title. Localized Markdown bodies must therefore never emit another
// <h1>: a leading `# Title` that matches the published title is dropped, while
// any other leading heading (including a standalone H1, or a leading heading
// when no title is supplied) is preserved and rebased so the shallowest kept
// heading becomes <h2>. Meaningful sections are never removed, and stored
// Markdown, snapshots, revisions, and drafts are untouched.
function normalizeLocalizedHeadings(html, title) {
  const headingRe = /<h([1-6])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/gi;
  const headings = [];
  html.replace(headingRe, (match, level, attrs, inner, offset) => {
    headings.push({ match, level: Number(level), attrs, inner, offset });
    return match;
  });
  if (headings.length === 0) return html;

  let drop = null;
  let kept = headings;
  if (headings[0].level === 1 && isDuplicateTitleHeading(headings[0].inner, title)) {
    drop = headings[0];
    kept = headings.slice(1);
  }

  const edits = [];
  if (drop) edits.push({ offset: drop.offset, length: drop.match.length, replacement: '' });

  if (kept.length > 0) {
    // Rebase so the shallowest kept heading becomes <h2>; deeper headings keep
    // their relative nesting (H1→H2, H2→H3, H3→H2, etc.).
    const minLevel = Math.min(...kept.map((heading) => heading.level));
    const shift = 2 - minLevel;
    for (const heading of kept) {
      const targetLevel = Math.max(2, Math.min(6, heading.level + shift));
      if (targetLevel === heading.level) continue;
      edits.push({
        offset: heading.offset,
        length: heading.match.length,
        replacement: `<h${targetLevel}${heading.attrs}>${heading.inner}</h${targetLevel}>`,
      });
    }
  }

  if (edits.length === 0) return html;
  edits.sort((left, right) => right.offset - left.offset);
  let result = html;
  for (const edit of edits) {
    result = result.slice(0, edit.offset) + edit.replacement + result.slice(edit.offset + edit.length);
  }
  return result;
}

export function renderLocalizedContent({ content, imageAlts, locale, currentContentId, contentLinkIndex, mediaIndex, title }) {
  const { tokens } = validateLocalizedBody({ content, imageAlts, locale, currentContentId, contentLinkIndex, mediaIndex, mode: 'publish' });
  const renderer = new marked.Renderer();
  const defaultLink = renderer.link;
  const defaultImage = renderer.image;
  renderer.link = function link(token) {
    const logical = parseLogicalContentReference(token.href);
    if (!logical) return defaultLink.call(this, token);
    const result = resolveLogicalContentReference(contentLinkIndex, logical.content_id, locale);
    const label = this.parser.parseInline(token.tokens);
    if (result.status === 'missing_content') fail('CONTENT_REFERENCE_MISSING', `Referenced content_id does not exist: ${logical.content_id}`);
    return result.path ? `<a href="${escape(result.path)}">${label}</a>` : label;
  };
  renderer.image = function image(token) {
    const logical = parseLogicalAssetReference(token.href, token.text);
    if (!logical) return defaultImage.call(this, token);
    const asset = resolveLogicalAssetReference(mediaIndex, logical.asset_id);
    if (!asset) fail('ASSET_REFERENCE_MISSING', `Referenced asset_id does not exist: ${logical.asset_id}`);
    const alt = imageAltState(imageAlts, logical.asset_id);
    if (!alt.supplied) fail('ASSET_ALT_MISSING', `Published asset requires image_alts[${logical.asset_id}]`);
    const dimensions = asset.width && asset.height ? ` width="${asset.width}" height="${asset.height}"` : '';
    return `<img src="${escape(asset.public_url)}" alt="${escape(alt.alt)}"${dimensions}>`;
  };
  const html = marked.parser(tokens, { renderer });
  const safe = sanitizeLocalizedHtml(html);
  if (/\b(?:content|asset):\/\//i.test(safe)) fail('LOGICAL_REFERENCE_LEAK', 'Custom logical schemes escaped rendering');
  return normalizeLocalizedHeadings(safe, title);
}

// Returns the public URL of the first asset:// image in the localized Markdown
// body (document order), or null when the article has no embedded image. Used
// for localized og:image / twitter:image and Article JSON-LD `image`.
export function firstLocalizedContentImage({ content, mediaIndex }) {
  if (!mediaIndex || !(mediaIndex.assetsById instanceof Map)) fail('MEDIA_INDEX_INVALID', 'A media index is required');
  const tokens = logicalTokens(content);
  let firstAssetId = null;
  visit(tokens, (token) => {
    if (firstAssetId) return;
    if (token.type !== 'image') return;
    const logical = parseLogicalAssetReference(token.href, token.text);
    if (logical) firstAssetId = logical.asset_id;
  });
  if (!firstAssetId) return null;
  const asset = resolveLogicalAssetReference(mediaIndex, firstAssetId);
  return asset?.public_url ?? null;
}
