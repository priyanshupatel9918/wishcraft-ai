# Setup guide: Render (free) + Supabase (free)

WishCraft AI runs on **Render's free web service with no Persistent Disk**. Everything that must survive restarts
lives in **Supabase**:

| What | Where it is stored |
|---|---|
| Orders and contact messages | Supabase Postgres tables `orders`, `messages` |
| Customer photos | Supabase Storage, **private** bucket `order-photos` |
| Admin password and keys | Render environment variables (never in the code or GitHub) |

Render's free filesystem is erased on every restart and redeploy, so the website refuses to start in production
unless Supabase is configured. Orders can't silently vanish.

Do the steps in order; allow about 20 minutes.

---

## 1. Create the Supabase project

1. Sign up at https://supabase.com and click **New project**.
2. Pick the **Free** plan, give it a name, set a database password (save it in a password manager; this app doesn't use it)
   and choose a region **close to your Render region** (e.g. both in Singapore, Frankfurt or US East).
3. Wait until the project finishes provisioning.

## 2. Create the tables and the private photo bucket

1. In Supabase open **SQL Editor > New query**.
2. Open `supabase/schema.sql` from this project, paste the whole file, and click **Run**. It is safe to run again.
3. Check **Table Editor**: you should see `orders` and `messages`. Check **Storage**: you should see a bucket
   `order-photos` with a **lock / "Private"** label.

The SQL turns on Row Level Security with no policies. The public "anon" key therefore cannot read or write anything,
and only your server (using the secret key) can.

## 3. Copy your Supabase URL and secret key

In Supabase go to **Project Settings > API** (or **API Keys**):

- **Project URL**, which looks like `https://abcdxyz.supabase.co` -> this is `SUPABASE_URL`
- A **secret** key -> this is `SUPABASE_SERVICE_ROLE_KEY`. Either works:
  - the new **Secret key** (`sb_secret_...`), or
  - the legacy **service_role** key (a long `eyJ...` token).
- **Do not** use the `anon` / "publishable" key. The server detects it and refuses to start.

Treat the secret key like a password: it can read every order. Never paste it into code, GitHub, chats or screenshots.
If it ever leaks, rotate it in the same Supabase page and update Render.

## 4. Put the code on GitHub (private repo)

```bash
cd wishcraft-ai
git init && git add . && git commit -m "WishCraft AI"
# create an empty PRIVATE repo on GitHub, then:
git remote add origin https://github.com/YOU/wishcraft-ai.git
git push -u origin main
```

`.gitignore` already excludes `.env` and `data/`. Before pushing, run `git status` and confirm no `.env` file is listed.

## 5. Deploy on Render (free)

**Option A: Blueprint (uses `render.yaml`)**
1. Render dashboard > **New > Blueprint**, pick your GitHub repo.
2. Render shows the variables marked "sync: false". Fill in:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | the Project URL from step 3 |
| `SUPABASE_SERVICE_ROLE_KEY` | the secret key from step 3 |
| `ADMIN_PASSWORD` | a long random password (at least 12 characters) |
| `CONTACT_EMAIL` | your public support email |

3. Click **Apply**.

**Option B: manual**
1. **New > Web Service**, connect the repo.
2. Runtime **Node**, Build command `npm install`, Start command `node server.js`, Instance type **Free**.
3. Add the same environment variables as above, plus `NODE_ENV=production`, `TRUST_PROXY=1`, `NODE_VERSION=22`.
4. Under **Advanced**, set Health Check Path to `/healthz`. **Do not add a Disk.**

When the deploy finishes, open **Logs**. You should see:

```
Storage:                  Supabase (abcdxyz.supabase.co), bucket "order-photos"
Storage self-check:       OK
```

If you see `Storage self-check FAILED`, the message says exactly what's wrong (see Troubleshooting).

Then add your custom domain in Render > **Settings > Custom Domains** if you have one (HTTPS is automatic). Use HTTPS
whenever you open `/admin`.

## 6. Prove it works end to end (please do this)

I tested everything against a local imitation of the Supabase API, because the development environment I used has no
internet access. I have **not** been able to test against your real Supabase or Render accounts, so please run this checklist once:

1. Open your site, place a test order **with a photo**. You should see the confirmation and an order reference.
2. Supabase > **Table Editor > orders**: your order row is there. **Storage > order-photos**: the photo is there.
3. Open `https://YOUR-SITE/admin` (user `owner`, your `ADMIN_PASSWORD`): the order and the photo thumbnail appear.
   Change the status, save, and refresh to confirm it stuck.
4. Render > your service > **Manual Deploy > Restart service** (or just wait for it to sleep and wake). Reload `/admin`:
   **the order and photo must still be there.** This proves nothing depends on Render's disk.
5. Open the photo's Supabase storage URL in a private browser window. It must **fail** (the bucket is private).
6. In `/admin` delete the test order; confirm the row and the photo disappear in Supabase.

## 7. Free-plan behavior you should know about

(Limits change; check the current pricing pages for Render and Supabase.)

- **Render free services sleep after ~15 minutes without traffic.** The first visitor afterwards waits roughly
  30-60 seconds while it wakes. Nothing is lost, it's just slow. Orders still save correctly.
- **Supabase free projects pause after about a week with no activity.** While paused, orders fail until you click
  **Restore** in the Supabase dashboard.
- **To avoid both**, create a free monitor (e.g. UptimeRobot) that requests
  `https://YOUR-SITE.onrender.com/healthz?deep=1` every 5 minutes. That keeps Render awake and touches the database
  so Supabase sees activity. One always-on free service fits within Render's monthly free hours, but verify that
  on Render's pricing page. If you'd rather accept cold starts, skip this.
- Free database storage is limited (hundreds of MB). Text orders are tiny; photos (up to 5 MB each) are what fill the
  storage bucket. Delete delivered orders you no longer need, which also removes their photos (this also matches your
  Privacy Policy retention promise).
- Back up occasionally: `/admin` > **Export CSV** saves all orders.

## 8. Moving existing orders (only if you have any)

If you ran an earlier version locally and have real orders in `data/`, copy them into Supabase (safe to re-run):

```bash
SUPABASE_URL=https://abcdxyz.supabase.co SUPABASE_SERVICE_ROLE_KEY=your-secret-key node tools/import-local-data.js ./data
```

(Type the key only in your own terminal; don't save it in a file you commit.)

## Troubleshooting

| Log message | Fix |
|---|---|
| `Supabase is not configured...` | Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in Render > Environment. |
| `ADMIN_PASSWORD is not set` / `at least 12 characters` | Set a longer `ADMIN_PASSWORD`. |
| `contains the PUBLIC (anon/publishable) key` | You pasted the wrong key. Use the secret / service_role key. |
| `Supabase rejected the key` | Wrong key, or a key from a different project. Re-copy both URL and key. |
| `table/bucket missing; run supabase/schema.sql` | Run step 2 in the SQL Editor of the same project. |
| `a column is missing` | Re-run the latest `supabase/schema.sql`. |
| `Bucket "order-photos" is PUBLIC` | Supabase > Storage > order-photos > make it **private**. |
| `Could not reach Supabase` | Check `SUPABASE_URL`; check the project isn't paused. |
| Customers see "please try again shortly" | Same causes as above; the real reason is in Render's Logs. |

## Security summary

- The secret key exists only in Render's environment variables. It is never sent to browsers and never appears in any
  page, script or response (the tests check this).
- Row Level Security is on with no public policies; the photo bucket is private; photos are viewable only through the
  password-protected `/admin`.
- Admin uses HTTP Basic auth over HTTPS, with failed-login throttling. Use a unique long password.
- No cookies, no trackers.
