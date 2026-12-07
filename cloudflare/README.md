# LESSON studio Cloudflare API

This is a **separate Worker for LESSON studio only**. Do not deploy before setting secrets and D1.

1. Create Cloudflare D1 database named `lesson-studio-db`; copy its database ID into `wrangler.toml`.
2. Run `npx wrangler d1 execute lesson-studio-db --remote --file=./schema.sql` from this directory, or paste `schema.sql` into D1 Console and execute.
3. Set Cloudflare Worker secrets `LOGIN_USER` and `LOGIN_PASSWORD` (do not put either in public GitHub source). Use a **new password**, not the one previously pasted into chat.
4. Deploy with `npx wrangler deploy`. Record the Worker HTTPS URL.
5. Only after verifying login and data operations, configure the PWA to call that URL. Do not import real student data until then.

API: POST /api/login {username,password} -> bearer token (12h); GET /api/data; PUT /api/data {data,revision}; POST /api/logout. All authenticated endpoints require Authorization: Bearer TOKEN. Origin is limited to the LESSON studio GitHub Pages origin. A shared account means anyone with credentials can edit/delete all data. For stronger security, use individual accounts and audit logs.

**Important:** The current GitHub Pages app still stores data locally. Deploying this Worker alone does not enable login or sync. Data is not encrypted at rest at the application layer; Cloudflare's infrastructure controls apply. Do not use for real student records until the PWA integration is deployed and tested.
