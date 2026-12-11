# WishCraft AI

An order-only storefront for personalized digital gifts. Customers browse gifts and submit an order request.
**You** (the owner) create each gift manually with your AI tools, take payment yourself, and deliver by email.
The site never generates AI images/videos and never shows payment confirmations.

- Zero dependencies - only Node.js 18+ (no `npm install` needed)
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
Run the automated checks with `npm test`.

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
Use **Export CSV** for bookkeeping. **Delete order** removes the order and photo (for customer deletion requests).

There is no automatic email sending; check `/admin` regularly (bookmark it on your phone). If you want email alerts later, add a
small notification call in `handleOrder()` in `server.js` (e.g. via your email provider's API).

## Deploy

The app needs a Node host with a **persistent disk** (orders and photos are stored in `DATA_DIR`). Serverless/static hosts
(Netlify, Vercel, GitHub Pages) will not work as-is.

**Option A - Render / Railway / Fly.io (easiest)**
1. Push this folder to a private GitHub repo (`.gitignore` already excludes `data/` and `.env`).
2. Create a new *Web Service* from the repo: build command empty, start command `node server.js`.
3. Add a **persistent disk/volume** (e.g. mounted at `/data`, 1 GB is plenty).
4. Set environment variables: `ADMIN_PASSWORD` (long & random), `DATA_DIR=/data`, `TRUST_PROXY=1`, `CONTACT_EMAIL=you@yourdomain.com`.
5. Add your custom domain; HTTPS is provided by the platform.

**Option B - Docker**
```bash
docker build -t wishcraft .
docker run -d -p 3000:3000 -v wishcraft-data:/data -e ADMIN_PASSWORD="change-me" -e CONTACT_EMAIL=you@yourdomain.com wishcraft
```

**Option C - VPS (Ubuntu)**
```bash
sudo apt install -y nodejs        # Node 18+; or use nvm / NodeSource for Node 22
git clone <your-repo> /srv/wishcraft && cd /srv/wishcraft
sudo npm i -g pm2
ADMIN_PASSWORD="change-me" DATA_DIR=/srv/wishcraft-data TRUST_PROXY=1 pm2 start server.js --name wishcraft
pm2 save && pm2 startup
```
Put Nginx or Caddy in front for HTTPS (Caddy: `yourdomain.com { reverse_proxy localhost:3000 }`).

**Backups:** copy `DATA_DIR` (contains `orders.json`, `messages.json`, `uploads/`) regularly. Treat it as private customer data.

## Security notes
- Admin uses HTTP Basic auth - **only use it over HTTPS in production**. Failed logins are rate limited.
- Orders: server-side validation, price set from the catalog, 5 MB photo limit with file-type sniffing (JPG/PNG/WebP), honeypot + per-IP rate limits.
- Strict Content-Security-Policy; admin renders customer text with `textContent` (no HTML injection); CSV export neutralises spreadsheet formulas.
- No cookies, no trackers.

## Project layout
```
server.js          web server, order intake, admin API
site.config.json   brand/contact settings        products.json   catalog (USD)
pages/             HTML templates (+ partials/)  public/         css, js, images
tools/make-images.js  artwork generator          tests/smoke.js  end-to-end checks
```
