# WishCraft AI

An order-only storefront for personalized digital gifts. Customers browse gifts and submit an order request.
**You** (the owner) create each gift manually with your AI tools, take payment yourself, and deliver by email.
The site never generates AI images/videos and never shows payment confirmations.

- Zero dependencies - only Node.js 18+ (no `npm install` needed). Data: Supabase in production, local files for development
- Pages: Home, Gifts (6 categories, 12 products), Order form, About, Contact, FAQ, Privacy Policy
- Owner admin panel at `/admin` (password protected): view orders + photos, set status, private notes, CSV export, contact messages

## Run it locally

```bash
cd wishcraft-ai
node server.js
```
Open http://localhost:3000. The console prints the admin URL, username (`owner`) and a generated password
(also saved in `data/admin-password.txt`). To choose your own:

```bash
ADMIN_PASSWORD="a-long-random-password" node server.js      # macOS / Linux
$env:ADMIN_PASSWORD="a-long-random-password"; node server.js  # Windows PowerShell
```
Run the automated checks with `npm test` (runs the full suite on the local backend and on a mock of the Supabase API).
Without `SUPABASE_*` variables, local runs store data in `./data` (development only).

## Customize before launch (important)

| What | Where |
|---|---|
| Contact email, response time, revision & retention wording, policy date | `site.config.json` (or `CONTACT_EMAIL` env var) |
| Products, prices (USD), descriptions, delivery times | `products.json` - prices are enforced on the server, so edit them only here |
| Gift artwork | `tools/make-images.js`, then `npm run images`; or drop your own SVG/PNG/JPG into `public/img/` and update `image` in `products.json` |
| Colors / fonts | `:root` variables at the top of `public/css/style.css` |
| About, FAQ, Privacy text | `pages/about.html`, `pages/faq.html`, `pages/privacy.html` |

Please review the **FAQ, Privacy Policy and refund/revision wording** so they match how you actually run the business
(these are sensible templates, not legal advice). The privacy page already discloses that photos/messages may be entered
into third-party AI tools - keep that true to the tools you use. The site shows no testimonials or sales numbers; add
real ones only when you have them.

## Your order workflow

1. Customer submits the form -> you see it in `/admin` (status **New**). The customer sees a confirmation with an order ID.
2. Click **Email customer**, confirm details and send your payment instructions (PayPal invoice, Wise, Stripe Payment Link, etc.). Set status **Confirmed**.
3. When payment arrives in your own payment account, set **Paid** (this is a manual note for you - the site never confirms payments).
4. Create the gift with your AI tools, check it, email it, set **Delivered**.
Use **Export CSV** for bookkeeping. **Delete order** removes the order and its photo (for customer deletion requests).

There is no automatic email sending; check `/admin` regularly (bookmark it on your phone). If you want email alerts later, add a
small notification call in `handleOrder()` in `server.js` (e.g. via your email provider's API).

## Deploy (Render free plan + Supabase)

The app keeps **no data on disk** in production. Orders and messages go to a Supabase database, customer photos to a
**private** Supabase Storage bucket, and secrets live only in Render's environment variables.

**Follow [SETUP.md](SETUP.md)**: it covers creating the Supabase project (run `supabase/schema.sql`), getting your URL and
secret key, pushing to GitHub, deploying with `render.yaml`, a post-deploy checklist, and free-plan caveats
(Render sleeps when idle; Supabase pauses after a week of inactivity).

Required environment variables on Render: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSWORD`
(12+ characters). In production the server **refuses to start** without them, rather than risk losing orders on
Render's temporary disk.

Other hosts: a VPS or Docker host that has its own persistent disk can still use local storage by setting
`ALLOW_LOCAL_STORAGE=1` and `DATA_DIR`, but Supabase works anywhere and is recommended.

## Security notes
- Admin uses HTTP Basic auth - **only use it over HTTPS in production**. Failed logins are rate limited.
- The Supabase secret key is server-side only (env var). Row Level Security is on, the photo bucket is private, and photos are shown only via the password-protected admin.
- Orders: server-side validation, price set from the catalog, 5 MB photo limit with file-type sniffing (JPG/PNG/WebP), honeypot + per-IP rate limits.
- Strict Content-Security-Policy; admin renders customer text with `textContent` (no HTML injection); CSV export neutralises spreadsheet formulas.
- No cookies, no trackers.

## Project layout
```
server.js          web server, order intake, admin API
store/             storage layer: supabase.js (production), local.js (development)
supabase/schema.sql  tables + private photo bucket (run once in Supabase SQL Editor)
render.yaml        Render free-plan blueprint (no disk)     SETUP.md  step-by-step setup
site.config.json   brand/contact settings        products.json   catalog (USD)
pages/             HTML templates (+ partials/)  public/         css, js, images
tools/make-images.js  artwork generator   tools/import-local-data.js  copy old local data to Supabase
tests/smoke.js + mock-supabase.js  end-to-end checks
```
