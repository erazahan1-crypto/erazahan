# Cloudflare Pages deployment

The public site is a static Astro build. The Pages Function at `functions/api/dreams.ts` accepts `POST /api/dreams` and stores each submission in Cloudflare D1. The D1 binding name is `DREAMS_DB` everywhere: the function, `wrangler.jsonc`, and the Pages dashboard.

## A. Local commands

Run these commands in the project directory before the first deploy:

```powershell
npm install
npm run build
npx wrangler pages functions build functions --outdir "$env:TEMP\erazahan-pages-functions"
npx wrangler login
```

`npm run build` must finish successfully and create `dist`. The final Wrangler command checks the Pages Function without deploying it.

The build also emits `dist/dream-symbol-locale-index.json`, a published-only HY-slug → localized article mapping consumed at runtime by the localized dream answer page to render related symbols. It contains only published snapshot paths/titles (no drafts or personal data).

## B. Create D1

1. Sign in with `npx wrangler login`.
2. Create the production database:

   ```powershell
   npx wrangler d1 create erazahan-dreams
   ```

3. Wrangler prints a `database_id`. Copy that value.

## C. Set the database ID

Open `wrangler.jsonc` and replace only this value:

```json
"database_id": "REPLACE_WITH_D1_DATABASE_ID"
```

Paste the real `database_id` from the creation command. Do not change the binding name `DREAMS_DB`.

## D. Apply the migration

Create the `dreams` table in the remote D1 database:

```powershell
npx wrangler d1 execute erazahan-dreams --remote --file=migrations/0001_create_dreams.sql
```

## E. Create a Cloudflare Pages project

1. Push this project, including `functions/`, `migrations/`, and `wrangler.jsonc`, to GitHub or GitLab.
2. In Cloudflare, open **Workers & Pages**, choose **Create application**, then **Pages**, then **Connect to Git**.
3. Select the repository and choose the production branch, normally `main`.

Git deployment is required for the first production deployment because Pages detects and deploys the native `functions/` directory together with the built static site. `wrangler pages deploy dist` uploads static assets only.

## F. Build settings

In the Pages project setup, use:

- Framework preset: `Astro`
- Build command: `npm run build`
- Build output directory: `dist`
- Node.js version: `22`

## G. Bind D1 to Pages

After the Pages project is created, open **Settings** > **Bindings** > **Add** > **D1 database**.

- Variable name: `DREAMS_DB`
- D1 database: `erazahan-dreams`
- Environment: `Production`

Add the same binding for Preview if you use preview deployments. The variable name must remain exactly `DREAMS_DB`.

## H. Answer notification email

Answer notifications use the Resend HTTPS API. Apply the email-tracking migration before deploying the notification code:

```powershell
npx wrangler d1 execute erazahan-dreams --remote --file migrations/0004_add_dream_email_tracking.sql
```

In **Settings** > **Variables and Secrets**, add:

- Encrypted secret `RESEND_API_KEY` — a Resend API key with sending access.
- Variable `EMAIL_FROM` — for example, `Erazahan <noreply@erazahan.info>` after the domain is verified. A provider test sender can be used temporarily.
- Variable `PUBLIC_SITE_URL` — for example, `https://erazahan.info`.

Do not commit the API key. If these values are missing or Resend is unavailable, an answer is still published; the admin UI reports that its email was not sent.

## I. First deploy

Finish the Pages setup and select **Save and Deploy**. Cloudflare runs `npm run build`, uploads `dist`, and deploys `functions/api/dreams.ts`. For later deploys, push a commit to the selected production branch.

## J. Verify D1 writes

After the Pages deployment completes, submit a test request. Replace the URL with the Pages URL shown in the dashboard:

```powershell
curl.exe -i -X POST "https://YOUR_PROJECT.pages.dev/api/dreams" -F "name=Test" -F "dream=Cloudflare D1 test"
```

The response must be `200` and contain `{"ok":true}`. Then verify the stored row:

```powershell
npx wrangler d1 execute erazahan-dreams --remote --command "SELECT id, name, dream, created_at FROM dreams ORDER BY created_at DESC LIMIT 10;"
```

The test entry must appear in the result. A `503` response means the `DREAMS_DB` binding is missing or points to the wrong database.

## K. Connect the custom domain

After the Pages URL and D1 test work, open the Pages project, go to **Custom domains**, then choose **Set up a custom domain**. Enter `erazahan.info` and follow Cloudflare's DNS instructions. If the domain's DNS zone is already managed by Cloudflare, it creates the required record automatically; otherwise add the displayed CNAME record at the current DNS provider. Confirm the domain only after Cloudflare reports it as active.

## Content updates

Content is versioned JSON in `src/data/`, not a hosted database. Updating content requires a commit and a new Pages deployment. Keystatic runs only in local development because its local-storage mode needs a writable filesystem; it is excluded from production builds.

## L. Dream locale and publication consent migrations (0009 - 0010 - 0011)

Apply the dream locale chain on the production D1 database in this exact order:

```powershell
npx wrangler d1 execute erazahan-dreams --remote --file migrations/0009_add_dream_submission_locale.sql
npx wrangler d1 execute erazahan-dreams --remote --file migrations/0010_add_dream_notification_operations.sql
npx wrangler d1 execute erazahan-dreams --remote --file migrations/0011_add_dream_publication_consent.sql
```

These commands are documentation only for this phase; nothing was executed against a remote database.

Rules:

- Run the whole chain before deploying the build that reads `locale`, `publication_consent_*`, or `public_dream_text`.
- The chain is additive: it adds columns and an index, backfills `locale` with the default `hy`, and leaves `publication_consent_at`, `publication_consent_version`, `publication_consent_revoked_at`, and `public_dream_text` as `NULL`. No consent is fabricated for legacy HY rows.
- Rolling back to a build that predates this chain is unsafe once it is applied, because the older code reads and updates rows without the publication-consent guard. Keep the new build deployed. If a rollback cannot be avoided, first withdraw publication for every consent-based record through the new admin action and keep the localized submission flag off.
- Localized RU/EN submissions stay disabled until `DREAM_SUBMISSIONS_LOCALIZED_ENABLED` is set deliberately. The activation flag never bypasses the consent requirement: RU/EN publication without live consent is rejected with `409`.
- The localized public answer pages (`/ru/otpravit-son/:id/`, `/en/submit-dream/:id/`) and the localized public list stay disabled until the separate server-side guard `DREAM_PUBLICATION_LOCALIZED_ENABLED` is set deliberately. While it is unset, those pages return `404` and admin RU/EN `publish`/`resend_notification` keep returning `409`. The flag is intentionally absent from `wrangler.jsonc`; do not add it during this phase.
- The RU/EN publication consent is confirmed by submitting the form itself (there is no checkbox): a prominent notice before the submit button explains that the dream, its interpretation and the provided name may be published while the email stays private. The server records `publication_consent_at` and `publication_consent_version` on submission for RU/EN and never fabricates consent for HY or legacy records.
- The admin action `unpublish_dream` is HY-only and applies only to answered legacy rows without consent. It keeps the row, the original text, and the `NULL` consent, and records the withdrawal timestamp instead.

## M. Turnstile protection for localized RU/EN submissions and comments

Localized dream submissions and comments are protected by Cloudflare Turnstile (Managed). HY forms and behaviour are unchanged.

Runtime configuration (Pages Settings → Variables and Secrets):

- `TURNSTILE_SITE_KEY` — public, non-secret site key (Pages variable; served by `GET /api/turnstile-config`).
- `TURNSTILE_SECRET_KEY` — Cloudflare secret; never committed, never logged.
- `TURNSTILE_ALLOW_TEST_KEYS` — set to `true` ONLY in an explicitly isolated local/test environment to allow the official test keys.

Activation model (fail-closed):

- `GET /api/dream-submission-availability` returns `available: true` only when both localized flags are enabled AND the Turnstile configuration is ready (both keys present; no test key on production; no test key without the isolation flag). The discovery CTA never appears for a misconfigured launch.
- `GET /api/turnstile-config` is the single runtime source of the public site key for the static RU/EN submission form. The runtime answer pages read the same `TURNSTILE_SITE_KEY` binding directly, so build-time and runtime keys cannot desync.
- Production (`ERAZAHAN_ADMIN_DEPLOYMENT_CLASS=production`) rejects official test site/secret keys fail-closed, regardless of `TURNSTILE_ALLOW_TEST_KEYS`.
- The presence of a test secret never enables the hostname/action bypass; only `TURNSTILE_ALLOW_TEST_KEYS=true` in a non-production environment does.
- Server-side Siteverify enforces `success`, `hostname` (`erazahan.info` / `www.erazahan.info`) and `action` (`dream_submit` / `dream_comment`) on every production token. `remoteip` is never sent. Verification times out after 5s and fails closed.
- A missing/broken Turnstile configuration never hides already-published localized answers; only the comment form is disabled and new submissions are rejected until the configuration is fixed.

Do not enable `DREAM_SUBMISSIONS_LOCALIZED_ENABLED` or `DREAM_PUBLICATION_LOCALIZED_ENABLED` without a working, verified Turnstile configuration. Real WAF rate-limiting rules (recommended, owner-configured) supplement Turnstile: one rule covering `POST /api/dreams`, `POST /api/dream-comments` and `POST /api/dream-reactions` if the plan allows.
