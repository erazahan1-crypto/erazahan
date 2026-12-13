import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const component = readFileSync('src/components/LocalizedDreamSubmissionPage.astro', 'utf8');
assert.match(component, /name="locale" value=\{locale\}/);
assert.match(component, /fetch\('\/api\/dreams'/);
assert.match(component, /button\.disabled\) return/);
assert.match(component, /button\.disabled = true/);
assert.match(component, /output\.textContent = message/);
assert.match(component, /status\.textContent = message/);
assert.doesNotMatch(component, /innerHTML|localStorage|sessionStorage/);
assert.match(component, /Email не публикуется/);
assert.match(component, /Your email is not published/);
assert.match(component, /После подготовки толкования ваш сон и ответ будут опубликованы на сайте/);
assert.match(component, /Электронная почта не публикуется/);
assert.match(component, /Once interpreted, your dream and its interpretation will be published on the website/);
assert.match(component, /Your email address will not be published/);
assert.doesNotMatch(component, /publication_consent/);
assert.match(component, /name="publication_notice_version" value=\{PUBLICATION_NOTICE_VERSION\}/);
assert.match(component, /data-localized-published/);

for (const [locale, route, title] of [['ru', 'otpravit-son', 'Отправить сон'], ['en', 'submit-dream', 'Submit a Dream']]) {
  const source = readFileSync(`src/pages/${locale}/${route}.astro`, 'utf8');
  assert.match(source, new RegExp(`locale=\"${locale}\"`));
  const html = readFileSync(`dist/${locale}/${route}/index.html`, 'utf8');
  assert.ok(html.includes(title));
  assert.ok(html.includes(`name="locale" value="${locale}"`));
  assert.ok(html.includes('name="publication_notice_version" value="2026-12-12"'));
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, new RegExp(`<link rel="canonical" href="https:\/\/erazahan\.info\/${locale}\/${route}\/">`));
  assert.equal(html.includes('rel="alternate" hreflang='), false);
  assert.equal(html.includes('data-published-list'), false);
}

console.log('Localized dream submission pages: routes, noindex canonicals, privacy copy, safe client rendering, and locale payloads OK');
