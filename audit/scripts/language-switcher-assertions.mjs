import assert from 'node:assert/strict';

// Validate the entire switcher before excluding it from legacy isolation checks.
export function withoutVerifiedLanguageSwitcher(html, current, links) {
  const matches = [...html.matchAll(/<nav\b(?=[^>]*\bdata-language-switcher\b)[^>]*>[\s\S]*?<\/nav>/g)];
  const expected = links.length > 1 && links.some((entry) => entry.locale === current) ? links : [];
  assert.equal(matches.length, expected.length ? 1 : 0, 'exactly one switcher only when available');
  if (!matches.length) return html;
  const nav = matches[0][0];
  const anchors = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)];
  const others = expected.filter((item) => item.locale !== current);
  assert.equal(anchors.length, others.length, 'switcher has no extra links');
  for (const item of others) {
    const matching = anchors.filter(([, attrs]) => attrs.includes(`href="${item.path}"`) && attrs.includes(`lang="${item.locale}"`) && attrs.includes(`hreflang="${item.locale}"`));
    assert.equal(matching.length, 1, `canonical ${item.locale} switcher link`);
  }
  assert.match(nav, new RegExp(`<span[^>]*aria-current="page"[^>]*lang="${current}"`));
  assert.equal((nav.match(/aria-current="page"/g) ?? []).length, 1);
  return html.replace(nav, '');
}
