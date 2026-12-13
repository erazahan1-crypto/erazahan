// Shared, dependency-free rendering helpers for public dream pages.
// Extracted verbatim from the HY public answer handler so the localized
// RU/EN pages reuse the exact same escaping, plain-text and markdown
// rendering as the existing HY page (single source of truth for safety).

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const normalizeText = (value: string): string => value.replace(/\s+/g, ' ').trim();

export const excerpt = (value: string, maximumLength: number): string => {
  const text = normalizeText(value);
  if (Array.from(text).length <= maximumLength) return text;

  const characters = Array.from(text);
  const cut = characters.slice(0, maximumLength + 1).join('');
  const boundary = cut.lastIndexOf(' ');
  if (boundary > 0) return `${cut.slice(0, boundary).trimEnd()}…`;
  const nextBoundary = text.indexOf(' ', maximumLength);
  return nextBoundary > 0 ? `${text.slice(0, nextBoundary).trimEnd()}…` : text;
};

export const renderPlainText = (value: string): string => escapeHtml(value).replace(/\r?\n/g, '<br />');

export const renderInlineMarkdown = (value: string): string => {
  const tokenPattern = /\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((\/(?!\/)[^)\s\\]+)\)/g;
  let output = '';
  let cursor = 0;

  for (const match of value.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    output += escapeHtml(value.slice(cursor, index));
    if (match[1]) {
      output += `<strong>${escapeHtml(match[1])}</strong>`;
    } else if (match[2] && match[3]) {
      output += `<a href="${escapeHtml(match[3])}" class="font-semibold text-violet-200 underline decoration-violet-400 underline-offset-2">${escapeHtml(match[2])}</a>`;
    }
    cursor = index + match[0].length;
  }

  return output + escapeHtml(value.slice(cursor));
};

export const renderMarkdown = (markdown: string): string => {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(`<p>${renderInlineMarkdown(paragraph.join(' '))}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length && listType) {
      blocks.push(`<${listType} class="list-${listType === 'ul' ? 'disc' : 'decimal'} space-y-1 pl-5">${list.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</${listType}>`);
      list = [];
      listType = null;
    }
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    const item = unordered?.[1] ?? ordered?.[1];
    const nextType = unordered ? 'ul' : ordered ? 'ol' : null;
    if (item && nextType) {
      flushParagraph();
      if (listType && listType !== nextType) flushList();
      listType = nextType;
      list.push(item);
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }

  flushParagraph();
  flushList();
  return blocks.join('');
};
