import { scanContentStore } from '../lib/content-source/multilingual-store.mjs';
import { buildDreamSymbolLocaleIndex } from '../lib/content-source/dream-symbol-locale-index.mjs';

export const prerender = true;

// Published-only HY-slug -> localized article mapping consumed at runtime by the
// localized dream answer page to render "related symbols" without broken links.
const body = JSON.stringify(buildDreamSymbolLocaleIndex(scanContentStore('src/data/content/dreams')));

export function GET() {
  return new Response(body, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // Content changes with every deploy, so never let intermediaries cache it stale.
      'cache-control': 'public, max-age=0, must-revalidate',
    },
  });
}
