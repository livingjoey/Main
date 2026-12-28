# Put the Beach Patrol Scheduler on the web (Render)

This puts the scheduler on its own web address, for example
`https://beach-patrol-scheduler.onrender.com`. Your admins sign in from any browser, all of them
see the same schedule, and it updates live.

**What it costs:** about **$7.25 a month** on Render. That's $7 for the smallest always-on server plus $0.25 for a 1 GB data disk.
A paid plan is needed because Render's free plan can't keep files and goes to sleep when nobody is using it.

**Time:** about 20 minutes. You need an email address and a payment card.

---

## Step 1 — Unzip the project

Unzip `beach-patrol-scheduler-deploy.zip`. You'll get a folder called `beach-patrol-scheduler` holding **7 files and no folders**:

`server.mjs` · `index.html` · `package.json` · `render.yaml` · `reset-admin.mjs` · `DEPLOY.md` · `README.md`

## Step 2 — Put the files on GitHub

Render installs apps from GitHub, a free site that stores code.

1. Go to **github.com** and create a free account (or sign in).
2. Click **+** (top right) → **New repository**.
   - Repository name: `beach-patrol-scheduler`
   - Choose **Private**.
   - Leave everything else as is → **Create repository**.
3. On the next page, click the link **uploading an existing file**.
4. Open the `beach-patrol-scheduler` folder on your computer, select **all 7 files** (Cmd+A on a Mac, Ctrl+A on Windows), and drag them onto the GitHub page. There are no folders, so any browser works.
5. Wait until all 7 files are listed → **Commit changes**.

> Check: the repository's main page should list `server.mjs`, `index.html`, `package.json` and `render.yaml` at the top level. Files left over from an earlier upload (like `tsconfig.json`) are harmless.

## Step 3 — Create the app on Render

1. Go to **render.com** → **Get Started** → sign up **with GitHub** (easiest).
2. In the Render dashboard click **New** → **Blueprint**.
3. Connect your GitHub account if asked, and give Render access to the `beach-patrol-scheduler` repository.
4. Select that repository. Render reads the `render.yaml` file and shows one web service,
   **beach-patrol-scheduler**, with a 1 GB disk.
5. Give the Blueprint a name (anything, e.g. "Beach Patrol") → **Deploy Blueprint** (or **Apply**).
   Add a payment card when asked.
6. Wait 3–5 minutes. Open the service → **Logs**. When you see
   `Beach Patrol Scheduler running`, it's live.

## Step 4 — Get your setup code

So nobody else can claim your scheduler before you do, the first setup asks for a one-time code.

1. In Render, open **beach-patrol-scheduler** → **Environment**.
2. Find **SETUP_CODE**, reveal it and copy it.

## Step 5 — Open it and set it up

1. At the top of the service page, click the web address (ending in `.onrender.com`).
2. You'll see **Set up the Beach Patrol Scheduler**:
   - Patrol name
   - First admin identifier (e.g. `ADM01`), display name and password
   - **Setup code**: paste the code from Step 4
   - Optionally tick the box for 76 placeholder lifeguards to try it out
3. Click **Create scheduler**. You're signed in.

## Step 6 — Add your other admins

Go to **Admins** → **Add admin** (up to 10 in total). Give each person:

- the web address,
- their identifier,
- their temporary password. They can change it under Admins → Reset password.

Bookmark the address in Chrome on each computer.

---

## Day to day

**Backups**

There are three kinds of copy. Only the first one can bring the whole hub back.

- **Full backup (the one to keep).** Sign in, open **Settings → Archive** and press **Download full backup**. You get one file,
  `beach-patrol-full-backup-<date>.zip`. Inside are the hub's whole database (every schedule, log, saved PDF and report, the
  monthly archive, admin sign-ins and guard PINs) and the Lost and Found pictures.
  It's worth doing at the end of each week and before every update. To make the copy the hub needs free disk space about the
  size of its database. If the disk is too full, it says so.
  **Keep this file somewhere safe. It holds everyone's sign-in records.** Passwords and PINs are stored scrambled, not as typed,
  but anyone who has the file can read everything the hub knows and could work out short PINs. Don't email it and don't leave it
  on a shared computer.
  Not inside: the photo on an open Missing Person report (the hub deletes it when the search ends and never copies it anywhere)
  and the keys on Render's **Environment** page.
  To put one back, see **Restoring from a full backup** below.
- **Render's own disk copies.** Render takes an automatic copy of the data disk every 24 hours and keeps each copy for 7 days.
  You can restore one from the service's **Disk** page. It puts the whole disk back as it was, so everything saved after that
  copy is lost. Render's own guide warns that a database brought back this way can come back damaged. Use it only when you
  have no full backup, and afterwards open **Shell** and run `node restore-check.mjs /var/data/beach-patrol.db`.
- **The schedule records as a JSON file.** `https://<your-address>/store/backup` (signed in) downloads only the records the
  schedule pages share: admins (without passwords), people, stands, criteria, weeks, time off, layouts, settings and the admin
  log. It does not hold guard PINs, training, Watchtower logs, saved PDFs, the archive or pictures, so it cannot bring the hub
  back by itself.

**Staffing layouts**

A layout saves which stands and units are open and how many guards each one uses. It never saves who is assigned. Every admin can see and load every layout.

- **Make one:** open **Layouts**, then choose **New from standard setup** or **From a day…**, adjust the stands, and save.
- **Use one:** on the schedule, click **Layouts**. Pick a layout and the days it applies to, such as Weekend, Weekdays or single days. You can also repeat it every week up to a date.
- **Short-staffed day:** click **Stands** under that day to close stands or lower guard counts for that day only. **Save as layout…** keeps that setup for next time.
- **Auto-Fill:** it always skips closed stands and slots a layout doesn't use.

**TV view**

Open `https://<your-address>/tv` in a TV's web browser, then type the code it shows under **Settings → TV**. The TV keeps itself up to date.
Remove a TV on the same page. **Training on the TV** is typed in there too.

**Updating the app**

If you get new files, upload them to the same GitHub repository the same way, replacing the old ones. Render redeploys automatically.
The scheduler is unavailable for about a minute while it restarts, so update outside busy hours.

**Your own web address (optional)**

You can add one later under the service's **Settings → Custom Domains**. Render walks you through the DNS record.

**If something goes wrong**

| What you see | What to do |
|---|---|
| Deploy fails with a Node.js error | Check Environment → `NODE_VERSION` is `24.22.1`, then **Manual Deploy → Deploy latest commit**. |
| "The setup code is incorrect" | Copy SETUP_CODE again from Environment. Check there's no space at either end. |
| Forgot the only admin password | In Render open **Shell** and run `node reset-admin.mjs ADM01` (see below). |
| The hub's data is lost or damaged | Put a full backup back: see **Restoring from a full backup** below. |
| Page loads but says "Sign in required" in a loop | Clear the site's cookies for the address and sign in again. |

### Resetting a forgotten admin password

If every admin is locked out, open the service in Render → **Shell**, then run:

```
node reset-admin.mjs ADM01
```

It prints a new temporary password for that identifier. Sign in with it and change it straight away.

### Restoring from a full backup

Use this when the hub's data is lost or damaged: the disk was lost, the service was deleted, the data went wrong, or the hub
has to move to a new Render service. You need a full backup file, `beach-patrol-full-backup-<date>.zip` (see **Backups** above).

What to expect:

- The hub goes back to the moment that backup was made. Anything entered after it is gone.
- The hub is out of use for about 20 minutes. Tell the patrol first.
- Admins keep their passwords and guards keep their PINs. People who had the hub open during those minutes may be asked to
  sign in again.
- If the hub still runs, download a fresh full backup of it first, in case you want to go back.
- The disk needs free room for about twice the size of the backup file. If step 4 says the disk is too full, make the disk
  bigger on the service's **Disk** page first. (Render lets you make a disk bigger, never smaller.)

Where things live on Render's disk:

| What | Where |
|---|---|
| The database | `/var/data/beach-patrol.db`. The `DB_PATH` line on the **Environment** page names this file. |
| Its two helper files, normally there only while the hub runs | `/var/data/beach-patrol.db-wal` and `/var/data/beach-patrol.db-shm` |
| Lost and Found pictures | `/var/data/lost-photos/` |
| The photo on an open Missing Person report | `/var/data/missing-photos/` |

The two helper files belong to the database beside them. They must never be left beside a different database, which is why
step 4 moves all three away together.

> **How far these steps were tested.** The whole procedure was run from start to finish on a test computer on Dec 28, 2026,
> with a folder standing in for Render's disk. A brand-new hub started from a full backup had the admins (their passwords
> worked), the guard PINs, training logs, time off requests, tasks, Lost and Found pictures and saved archive months.
> What could **not** be tried is Render itself. Everything marked *(Render: not tried)* comes from Render's own guides as
> they read on Dec 28, 2026, and Render changes its screens from time to time. Do one practice run on a quiet day before
> you need it.

**1. Check the backup file (optional, on your own computer).** If your computer has Node (from nodejs.org), open a terminal
in the folder that holds the hub's files and run:

```
node restore-check.mjs path/to/beach-patrol-full-backup-2026-12-28.zip
```

It only reads the file. It must end with `This backup looks good.` It lists the admins, how many guards have a PIN, the weeks
and the newest change, so you can see that it is the right hub and how old the backup is. (A line that starts with
`ExperimentalWarning` is normal.) Step 4 runs the same check on the server, so you may skip this step.

**2. Send the file to the server's disk.** *(Render: not tried)*

1. One time only, let your computer connect to Render: in a terminal run `ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519`.
   Then in Render open **Account Settings**, find **SSH Public Keys**, click **+ Add SSH Public Key** and paste in what the file
   `~/.ssh/id_ed25519.pub` holds.
2. Find the service's SSH address. It looks like `srv-abc123@ssh.oregon.render.com`. Render shows it on the service's page
   (look for **Connect**, then **SSH**).
3. In Render open the service → **Shell** and run `mkdir -p /var/data/restore`.
4. On your computer run this as one line, with your own file name and your own SSH address:

```
scp -s beach-patrol-full-backup-2026-12-28.zip srv-abc123@ssh.oregon.render.com:/var/data/restore/
```

**3. Make the hub let go of its database.** *(Render: not tried)* On Render the **Shell** only works while the service is
running, so the service cannot simply be stopped. Instead the hub is pointed at an empty stand-in database for a few minutes:

1. Service → **Environment** → `DB_PATH` → **Edit** → change the value to exactly `/var/data/standby/standby.db` → **Save and deploy**.
2. Open **Logs** and wait for `Beach Patrol Scheduler running`.

The hub now shows its first-time setup page. Leave it alone. Nobody can get in without the setup code.
Type the path exactly as written. The stand-in must sit in its own folder (`standby/`), because a hub clears out any picture
that its own database does not name from the folder it runs in.

**4. Put the backup in place.** In **Shell**, run this one line. Use your own file name.

```
node restore-check.mjs /var/data/restore/beach-patrol-full-backup-2026-12-28.zip --unpack /var/data
```

- It checks the backup first and changes nothing unless the backup is good.
- Then it moves the old database, its two helper files and the old Lost and Found pictures into a new folder,
  `/var/data/before-restore-<date and time>/`. Nothing is deleted.
- Then it puts the database from the backup at `/var/data/beach-patrol.db` and its pictures in `/var/data/lost-photos/`.
  It leaves `/var/data/missing-photos/` alone.
- It must end with `This backup looks good.` and `Unpacked into /var/data`. (A line that starts with `ExperimentalWarning`
  is normal.)
- If it says `STOP`, nothing was changed. Read what it says. It stops when the hub is still using the database (step 3 was
  skipped), when the file is damaged, and when the disk is too full.

This command was tried on the test computer. Render's **Shell** itself was not *(Render: not tried)*: this guide already
relies on it for `node reset-admin.mjs`, which runs the same way.

**5. Point the hub back at its database.** *(Render: not tried)* Service → **Environment** → `DB_PATH` → **Edit** → change the
value back to exactly `/var/data/beach-patrol.db` → **Save and deploy**. Wait for `Beach Patrol Scheduler running` in **Logs**.

**6. Check the hub.**

- Open the hub and sign in as an admin with your usual password.
- On a phone, open the guard view and sign in with a guard's PIN.
- Look at this week's schedule, at **Settings → Archive** (the saved months are listed) and at a Lost and Found report that has
  a picture.
- A Missing Person report that was open when the backup was made is open again. On a new disk it has no photo, because that
  photo is never in a backup: add the photo again if the search is still on. On the same disk the photo is still there, unless
  the hub had already deleted it.
- Press **Download full backup** once, so you hold a backup of the hub as it is now. The "Last full backup" line on that page
  does not know about the file you just put back: a backup cannot hold a note about its own download.

**7. A week later, tidy up.** When you are sure everything is right, open **Shell** and run:

```
rm -r /var/data/before-restore-* /var/data/standby /var/data/restore
```

These folders take up disk space, and two of them hold sign-in records. Until you do this, the data as it was before the
restore is still in `/var/data/before-restore-<date and time>/`. Putting it back is a job for IT: with the hub on the stand-in
database (step 3), move the restored files away and move the files in that folder back to `/var/data/`, then do step 5.

**If the hub is on a brand-new Render service** (the old one is gone):

- Create the app as in Step 3 at the top of this guide, from the same GitHub repository. Skip Steps 4 and 5: do **not** set
  the new hub up. Then follow steps 1 to 6 above.
- Type your own keys in again on the **Environment** page if you used them: `WATCHTOWER_CLIENT_ID`,
  `WATCHTOWER_CLIENT_SECRET`, `ANTHROPIC_API_KEY`, `HUB_READ_KEY`. They are not in the backup. Render makes a new `AUTH_SECRET`
  and a new `SETUP_CODE` by itself. That is fine: it only means that every admin signs in again, with the usual password.
- If the web address changed, give everyone the new one. Guards type their PIN once at the new address. *(not tried)* Each
  phone has to turn alerts on again and each TV has to be paired again, because both belong to the old address.

---

## Technical notes (for IT)

- **Server:** `server.mjs` is the whole server bundled into one file. It needs Node ≥ 22.13 and the two npm packages named in `package.json` (`@anthropic-ai/sdk` and `@cantoo/pdf-lib`). Render installs them with `npm install` at every deploy (the build command in `render.yaml`), so a deploy needs the npm registry to be reachable. `npm start` runs it, and it serves `index.html` from the same folder.
- **Data:** a single SQLite file at `DB_PATH` (the Render disk), plus two folders of pictures beside it: `lost-photos/` and `missing-photos/`. `node restore-check.mjs <file>` checks a full backup or a database file without changing it.
- **Source:** the readable source (TypeScript, tests and the build scripts) is in the separate source zip. Rebuild the two files from it with `npm run build:web` plus the esbuild bundle step in its README.
- **Security:**
  - Sign-in is checked on the server. Sessions use HttpOnly, SameSite=Strict, Secure cookies. An admin stays signed in for 2 weeks after signing in (`TOKEN_TTL_HOURS` changes it; the default is 336). Changing an admin's password signs that admin out on every device.
  - Changes require a same-site custom header.
  - Password hashes (PBKDF2-SHA256) are never sent to browsers.
  - Failed sign-ins are rate-limited.
  - Pages carry a strict Content-Security-Policy and `noindex`.
- **Limits:** one instance only, because a disk can't be shared between instances.

---

## Connect Claude (optional)

The hub can call Claude from the server. The key stays on Render and never reaches the browser.

1. Go to **platform.claude.com** (the Claude Console, separate from a claude.ai login), sign in, add a little credit under **Billing**, then open **API keys** → **Create key**. Copy it (it starts with `sk-ant-`).
2. In Render, open **beach-patrol-scheduler** → **Environment** → **Add environment variable**: key `ANTHROPIC_API_KEY`, value the key → **Save, rebuild, and deploy**.
3. Signed in as an admin, open `/store/claude/status` on your hub's address (it should say `"connected": true`), then `/store/claude/test` for a one-line reply from Claude.

Optional: `CLAUDE_MODEL` picks a different model (default `claude-opus-5-5`).

What uses it: Melvin (the admin assistant), and the protocol archive (Training → Medical Training → Scenarios → **Protocols**). With the key set, the archive reads an uploaded protocol PDF itself: one of up to 30 pages right after the upload, a longer one when an admin presses **Read with Claude**, because a whole book is several hundred requests on this account. Without the key the archive still keeps every PDF, and a reading file made for a PDF can be added next to it.

---

## Read-only key (optional)

`HUB_READ_KEY` lets Claude look at live hub data at `/ro/...`. It can't change anything: those addresses use a database connection that SQLite itself opens read-only, answer only GET, and never contact Watchtower or send alerts.

1. Make a long random value (at least 32 characters; a password manager's generator works). Don't paste it into a chat or commit it.
2. In Render, open **beach-patrol-scheduler** → **Environment** → **Add environment variable**: key `HUB_READ_KEY`, value the random text → **Save, rebuild, and deploy**.
3. In the Claude project's cloud environment settings, add a **network secret** for host `beach-patrol-scheduler.onrender.com`, header `X-Hub-Read-Key`, with the same value.

`GET /ro` lists the addresses. **Turn it off:** delete the variable in Render. **Change it:** replace the value in both places.

Never returned: passwords, PINs, alert subscriptions and keys, pay, contact details, time off, form answers, who was sick, missing persons' names or descriptions, B units' training, and typed notes about people. Each use is written to the Render log without the key.
