// Checks a full backup before it is used. Run it on the server (Render > Shell) or on any computer with Node:
//   node restore-check.mjs <the backup .zip, or a .db file>              only looks, changes nothing
//   node restore-check.mjs <the backup .zip> --unpack /var/data          checks it, then puts beach-patrol.db and
//                                                                         lost-photos/ into that folder
// The backup itself is only read. --unpack deletes nothing: a database and pictures that are already in the folder are
// moved into a new folder before-restore-<time> beside them. It refuses to run while the hub is using that database.
// The steps around it are in DEPLOY.md under "Restoring from a full backup".
import { DatabaseSync } from 'node:sqlite';
import { crc32 } from 'node:zlib';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, renameSync, rmSync, statfsSync, statSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

class Stop extends Error {}
const stop = (msg) => { throw new Stop(msg); };
const size = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const PICTURE = /^lost-photos\/[0-9a-f]{32}\.jpg$/;

// ---------- reading the .zip (the hub writes it with nothing compressed, so files are read straight out of it) ----------
function listZip(fd, total) {
  const tail = Buffer.alloc(Math.min(total, 65557));
  readSync(fd, tail, 0, tail.length, total - tail.length);
  let end = tail.length - 22;
  while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) stop('The end of the .zip is missing. The download was probably cut off. Download the backup again.');
  const count = tail.readUInt16LE(end + 10), listSize = tail.readUInt32LE(end + 12), listAt = tail.readUInt32LE(end + 16);
  const list = Buffer.alloc(listSize);
  if (listAt + listSize > total || readSync(fd, list, 0, listSize, listAt) !== listSize) stop('The list of files in the .zip is damaged.');
  const entries = [];
  for (let i = 0, at = 0; i < count; i++) {
    if (at + 46 > list.length || list.readUInt32LE(at) !== 0x02014b50) stop('The list of files in the .zip is damaged.');
    const nameLen = list.readUInt16LE(at + 28), local = list.readUInt32LE(at + 42), head = Buffer.alloc(30);
    readSync(fd, head, 0, 30, local);
    entries.push({ name: list.subarray(at + 46, at + 46 + nameLen).toString('utf8'), method: list.readUInt16LE(at + 10), crc: list.readUInt32LE(at + 16), size: list.readUInt32LE(at + 24), start: local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28) });
    at += 46 + nameLen + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32);
  }
  return entries;
}
// Reads one file out of the .zip piece by piece and checks it against its checksum. With `dest` it is also written
// there (never over an existing file). Without, `keep` collects a small file's text.
function takeOut(fd, entry, dest, keep) {
  const buf = Buffer.allocUnsafe(1 << 20), out = dest ? openSync(dest, 'wx', 0o600) : null;
  let left = entry.size, at = entry.start, sum = 0;
  try {
    while (left > 0) {
      const n = readSync(fd, buf, 0, Math.min(buf.length, left), at);
      if (!n) break;
      sum = crc32(buf.subarray(0, n), sum);
      if (out !== null) writeSync(out, buf, 0, n);
      if (keep) keep.push(Buffer.from(buf.subarray(0, n)));
      at += n; left -= n;
    }
  } finally { if (out !== null) closeSync(out); }
  return left === 0 && (sum >>> 0) === entry.crc;
}

// ---------- looking inside the database ----------
function checkDatabase(dbFile, picturesInBackup) {
  let db;
  try { db = new DatabaseSync(dbFile, { readOnly: true }); } catch (e) { stop(`The database could not be opened: ${e.message}`); }
  try {
    let problems;
    try { problems = db.prepare('PRAGMA integrity_check').all().map((r) => String(Object.values(r)[0])).filter((x) => x !== 'ok'); } catch (e) { stop(`This is not a database the hub can use: ${e.message}`); }
    if (problems.length) stop(`SQLite's own check found damage in the database:\n  ${problems.slice(0, 10).join('\n  ')}\nDo not use this backup. Try an earlier one.`);
    console.log("Database: SQLite's own check says ok.");
    const one = (sql) => { try { return db.prepare(sql).get(); } catch { return null; } };
    const all = (sql) => { try { return db.prepare(sql).all(); } catch { return []; } };
    const n = (sql) => one(sql)?.n ?? 'none (no such table)';
    const admins = all("SELECT data FROM app_docs WHERE collection = 'admins' AND data IS NOT NULL").map((r) => JSON.parse(r.data));
    const weeks = all("SELECT id FROM app_docs WHERE collection = 'weeks' AND data IS NOT NULL ORDER BY id").map((r) => r.id);
    const months = all('SELECT month FROM archive_months ORDER BY month').map((r) => r.month);
    const named = all("SELECT photo FROM lost_items WHERE photo IS NOT NULL AND photo <> ''").map((r) => r.photo);
    const newest = one('SELECT MAX(updated_at) AS t FROM app_docs')?.t;
    console.log('\nWhat is inside:');
    const line = (what, value) => console.log(`  ${what.padEnd(30)} ${value}`);
    line('Admins', `${admins.length}${admins.length ? ` (${admins.map((a) => a.identifier).join(', ')})` : ''}`);
    line('Admins with a password', admins.filter((a) => a.hash).length);
    line('People', n("SELECT COUNT(*) AS n FROM app_docs WHERE collection = 'personnel' AND data IS NOT NULL"));
    line('Guards with a PIN', n('SELECT COUNT(*) AS n FROM guard_pins'));
    line('Weeks', `${weeks.length}${weeks.length ? ` (${weeks[0]} to ${weeks[weeks.length - 1]})` : ''}`);
    line('Time off requests', n('SELECT COUNT(*) AS n FROM time_off_requests'));
    line('Training logs', n('SELECT COUNT(*) AS n FROM training_logs'));
    line('Tasks (Projects)', n('SELECT COUNT(*) AS n FROM pj_items'));
    if (one('SELECT COUNT(*) AS n FROM lost_items')) line('Lost and Found reports', n('SELECT COUNT(*) AS n FROM lost_items')); // backups from 2026 only
    line('Saved archive months', `${months.length}${months.length ? ` (${months[0]} to ${months[months.length - 1]})` : ''}`);
    line('Phones signed up for alerts', n('SELECT COUNT(*) AS n FROM push_subs'));
    line('Newest change to the schedule', newest ? `${newest} UTC` : 'none');
    if (picturesInBackup && named.length) {
      const missing = named.filter((p) => !picturesInBackup.has(`lost-photos/${p}.jpg`));
      line('Lost and Found pictures', `${named.length} named in the database, ${named.length - missing.length} of them in this backup`);
      if (missing.length) console.log(`  NOTE: ${missing.length} picture(s) named in the database are not in the backup. Those reports will show without a picture.`);
    }
    const tables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) => `${t.name} ${db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get().n}`);
    console.log(`\nRows in each of the ${tables.length} tables:\n  ${tables.join(' · ')}`);
    if (!admins.length) stop('This database has no admins, so nobody could sign in. It is not a backup of a hub that was set up.');
  } finally { db.close(); }
}

// Is a running program holding this file open? Looked up the Linux way; on other systems the answer is "cannot tell".
function heldOpen(file) {
  try {
    for (const pid of readdirSync('/proc')) {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
      let open = [];
      try { open = readdirSync(`/proc/${pid}/fd`); } catch {}
      for (const fd of open) { try { if (readlinkSync(`/proc/${pid}/fd/${fd}`) === file) return true; } catch {} }
    }
  } catch {}
  return false;
}
// A hidden work folder for the database while it is checked: in the unpack folder, else beside the .zip, else in the
// computer's temporary folder.
function workFolder(places) {
  for (const p of places) { try { return mkdtempSync(join(p, '.restore-check-')); } catch {} }
  stop('There is nowhere to put the database while it is checked (no folder could be written to).');
}

function main() {
  const args = process.argv.slice(2);
  const unpackAt = args.indexOf('--unpack');
  const unpackTo = unpackAt >= 0 ? args[unpackAt + 1] : null;
  const file = args.find((a, i) => !a.startsWith('--') && (unpackAt < 0 || i !== unpackAt + 1));
  if (!file || (unpackAt >= 0 && !unpackTo)) stop('Usage: node restore-check.mjs <backup .zip or .db> [--unpack <folder>]');
  if (!existsSync(file)) stop(`There is no file at ${file}.`);
  const total = statSync(file).size, fd = openSync(file, 'r');
  let work = null;
  try {
    const magic = Buffer.alloc(16);
    readSync(fd, magic, 0, 16, 0);
    console.log(`Checking ${basename(file)} (${size(total)})`);

    // A plain database file: check it where it is.
    if (magic.toString('latin1').startsWith('SQLite format 3')) {
      if (unpackTo) stop('--unpack works with the .zip from "Download full backup". A plain .db file is copied into place by hand.');
      checkDatabase(file, null);
      console.log('\nThis database looks good.');
      return;
    }
    if (total < 22 || magic.readUInt32LE(0) !== 0x04034b50) stop('This is neither a .zip from "Download full backup" nor a database file.');

    const entries = listZip(fd, total);
    const dbEntry = entries.find((e) => e.name === 'beach-patrol.db');
    const readme = entries.find((e) => e.name === 'README.txt');
    const pictures = entries.filter((e) => PICTURE.test(e.name));
    const other = entries.filter((e) => e !== dbEntry && e !== readme && !pictures.includes(e));
    if (!dbEntry) stop('There is no beach-patrol.db in this .zip. It is not a full backup made by the hub.');
    if (entries.some((e) => e.method !== 0)) stop('This .zip was packed again by another program. Unzip it and check the database inside: node restore-check.mjs beach-patrol.db');
    if (other.length) console.log(`  NOTE: ${other.length} file(s) the hub did not put there are ignored: ${other.slice(0, 5).map((e) => e.name).join(', ')}`);

    // Before anything is read: the hub must not be using the database in the unpack folder, and the disk needs room.
    const target = unpackTo ? (existsSync(unpackTo) ? realpathSync(unpackTo) : stop(`There is no folder ${resolve(unpackTo)}.`)) : null;
    const old = target ? ['beach-patrol.db', 'beach-patrol.db-wal', 'beach-patrol.db-shm', 'lost-photos'].filter((f) => existsSync(join(target, f))) : [];
    if (target) {
      const live = join(target, 'beach-patrol.db');
      const next = 'Nothing was changed.\nFirst point the hub at the stand-in database: DEPLOY.md, "Restoring from a full backup", step 3.';
      if (process.env.DB_PATH && resolve(process.env.DB_PATH) === live) stop(`The hub is set to use the database in ${target} right now (DB_PATH). ${next}`);
      if (heldOpen(live)) stop(`A running program (the hub) has the database in ${target} open right now. ${next}`);
      const free = (() => { try { const d = statfsSync(target); return d.bavail * d.bsize; } catch { return null; } })();
      const need = dbEntry.size + pictures.reduce((sum, e) => sum + e.size, 0) + (16 << 20);
      if (free !== null && free < need) stop(`The disk does not have enough free space: ${size(need)} is needed and ${size(free)} is free. Nothing was changed.\nMake the disk bigger (Render: the service's Disk page), then run this again.`);
    }

    // Every file is read once and checked against the checksum the hub wrote for it.
    if (readme) {
      const text = [];
      if (!takeOut(fd, readme, null, text)) stop('README.txt inside the .zip is damaged. Download the backup again, or try an earlier one.');
      const made = /^Made: .*$/m.exec(Buffer.concat(text).toString('utf8'));
      if (made) console.log(`  ${made[0].trim()}`);
    }
    for (const e of pictures) if (!takeOut(fd, e, null)) stop(`${e.name} inside the .zip is damaged. Download the backup again, or try an earlier one.`);
    if (pictures.length) console.log(`  pictures: ${pictures.length} Lost and Found picture(s), all whole`);
    work = workFolder([target, dirname(resolve(file)), tmpdir()].filter(Boolean));
    const dbCopy = join(work, 'beach-patrol.db');
    if (!takeOut(fd, dbEntry, dbCopy)) stop('beach-patrol.db inside the .zip is damaged. Download the backup again, or try an earlier one.');
    console.log(`  database: ${size(dbEntry.size)}, arrived whole`);
    checkDatabase(dbCopy, new Set(pictures.map((e) => e.name)));
    console.log('\nThis backup looks good.');

    if (target) {
      // The pictures are written into the work folder first. Only when everything is there: the old database and
      // pictures are moved aside (never deleted), and the new ones are moved into place.
      const picCopy = join(work, 'lost-photos');
      if (pictures.length) mkdirSync(picCopy, { mode: 0o700 }); // backups from 2026 can have them
      for (const e of pictures) if (!takeOut(fd, e, join(picCopy, basename(e.name)))) stop(`${e.name} could not be written whole. Nothing was changed. Check the free space on the disk.`);
      if (old.length) {
        const aside = join(target, `before-restore-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`);
        mkdirSync(aside, { mode: 0o700 });
        for (const f of old) renameSync(join(target, f), join(aside, f));
        console.log(`The database and pictures that were in ${target} are now in ${aside}. Nothing was deleted.`);
      }
      if (pictures.length) renameSync(picCopy, join(target, 'lost-photos'));
      renameSync(dbCopy, join(target, 'beach-patrol.db'));
      console.log(`Unpacked into ${target}: beach-patrol.db${pictures.length ? ` and lost-photos (${pictures.length} picture(s))` : ''}.`);
      console.log('Next: point the hub back at this database (DEPLOY.md, "Restoring from a full backup", step 5).');
    }
  } finally {
    closeSync(fd);
    if (work) rmSync(work, { recursive: true, force: true });
  }
}

try {
  main();
} catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error(`\nSTOP: ${e.message}`);
  process.exitCode = 1;
}
