'use strict';
// "Backup NLP data" / "Restore NLP data" (Database screen): move the whole NLP installation of one computer to another.
//
// Backup: ONE zip file = the dictionary database (dictionaries.nlpdb.gz, the same file as Database -> Backup) + manifest.json
//   + every file of the Elsevier NLP installation directory (Settings -> Elsevier NLP Installation Directory) stored as nlp-install/<relative path>,
//   EXCEPT what Deploy / Recompile all rebuild: the deployed dictionary files of msdata / xfdata / gsdata and every compiled *batch file
//   (.grbatch .rgbatch .rsbatch .msbatch .xrbatch .cobatch), plus DictionaryBackup, _relation_backups, temporary and log files.
// Restore: 1. the database is restored from the zip (as Database -> Restore from backup)
//          2. the installation files of the zip are copied over the Elsevier NLP Installation Directory (files with the same name are replaced)
//          3. the dictionaries are deployed from the restored database into the cartridges (as Database -> Deploy dictionaries)
//          4. all patterns are recompiled (as Patterns -> Recompile all).
//   Step 2 comes before step 3 because deploying needs the cartridge folders to exist.
const fs = require('fs');
const path = require('path');

const DUMP_NAME = 'dictionaries.nlpdb.gz';
const ROOT = 'nlp-install';                   // folder inside the zip; the installation directory itself can have any name on either computer
const OLD_ROOTS = ['MEDSCAN'];               // zips made by the first version of the backup
const DICT_DIRS = new Set(['msdata', 'xfdata', 'gsdata']);

// ctx: { app, ipcMain, dialog, getStore, getMainWindow, dbBackup(opts), dbRestore(opts), deployDicts(opts), listCartridgesIn(dir), DEPLOY_FILE_MAP }
module.exports = function setupNlpData(ctx) {
  const { app, ipcMain, dialog, getStore, getMainWindow, dbBackup, dbRestore, deployDicts, listCartridgesIn, DEPLOY_FILE_MAP } = ctx;
  const deployed = DEPLOY_FILE_MAP.map(m => String(m.file).toLowerCase());
  const send = (step, msg) => { try { getMainWindow().webContents.send('nlpdata:progress', { step, msg }); } catch { } };
  let busy = false;

  // a file that Deploy writes again (dictionary export) or that Recompile all builds: not part of the backup
  // never in a backup (both options): logs, command / batch scripts, zip files
  const NEVER = /\.(log|cmd|bat|zip)$/i;
  // dataOnly: also no program files (.exe); the deployed dictionaries stay in (a Linux server has no Deploy step) - the zip is for a computer with its own executables
  // dictText: the deployed dictionary files (msdata / xfdata / gsdata, text .tab files) go into the zip; otherwise they are left out and Restore deploys them from the database dump
  const isRebuilt = (p, dataOnly, dictText) => {
    const b = path.basename(p).toLowerCase();
    if (NEVER.test(b)) return true;
    if (/batch$/.test(b)) return true;                                   // compiled patterns are platform specific: rebuilt on the target
    if (dataOnly && /\.exe$/.test(b)) return true;
    if (dictText || !DICT_DIRS.has(path.basename(path.dirname(p)).toLowerCase())) return false;
    return deployed.some(f => b === f || b.endsWith('.' + f));
  };
  // text files whose CRLF line ends are turned into LF in the zip when the LF option is on (the files on disk are not touched); anything else, and any file with a NUL byte, is stored as it is
  const LF_EXT = new Set(['.msgrep', '.ini', '.delta', '.txt', '.cs', '.ms']);
  const LF_MAX = 64 * 1024 * 1024;
  const lfBuffer = (abs) => {
    if (!LF_EXT.has(path.extname(abs).toLowerCase())) return null;
    const st = fs.statSync(abs);
    if (st.size > LF_MAX) return null;
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) return null;
    if (!buf.includes(13)) return buf;
    const out = Buffer.allocUnsafe(buf.length); let j = 0;
    for (let i = 0; i < buf.length; i++) { if (buf[i] === 13 && buf[i + 1] === 10) continue; out[j++] = buf[i]; }       // CR LF -> LF (a lone CR stays)
    return out.subarray(0, j);
  };
  // Term Control tables (Dictionary management -> Browse -> Term Control: chemNames, Ontology, keywords, xwords*, bracketstop, spelling) do not depend on the cartridge / organism: a file with the same name and
  // the same content found in several cartridges goes into the zip ONCE (the first one); the manifest lists the other places and Restore copies the file there.
  const TERM_CONTROL_TABLES = ['chemnames', 'ontology', 'keywords', 'xwords', 'xwords_cells', 'xwords_cas', 'xwords_comb', 'bracketstop', 'spelling'];
  const TERM_CONTROL_FILES = ['chemnames.tab.e', 'ontology.tab', 'keywords.tab.e', 'xwords.tab', 'xwords_cells.tab', 'xwords_cas.tab', 'xwords_comb.tab', 'bracketstop.tab', 'spelling.tab'];
  const isTermControl = (abs) => { const b = path.basename(abs).toLowerCase(); return TERM_CONTROL_FILES.some(f => b === f || b.endsWith('.' + f)); };
  const sha256 = (abs) => new Promise((res, rej) => { const h = require('crypto').createHash('sha256'); fs.createReadStream(abs).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
  const skipEntry = (rel, name) => {
    const top = rel.split(path.sep)[0];
    if (rel.split(path.sep).slice(0, 2).join('/').toLowerCase() === 'bin/msdata') return true;      // the shared <installation>/bin/msdata folder (old Deploy output): not used by MedScan at run time
    if (top.toLowerCase() === 'dictionarybackup' || /^_(tmp|restore)/i.test(top) || name.toLowerCase() === '_relation_backups') return true;
    return /^dict_compile_errors/i.test(name) || /^comp_.*\.log$/i.test(name) || / - copy(\.|$)/i.test(name);
  };
  // every file to back up: [{ abs, rel }]
  const listFiles = (root, dataOnly, dictText) => {
    const out = [];
    const walk = (dir) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => { const x = a.name.toLowerCase(), y = b.name.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; });   // fixed order on any file system: the first copy of a shared term-control file is always from the alphabetically first cartridge
      for (const e of entries) {
        const abs = path.join(dir, e.name), rel = path.relative(root, abs);
        if (skipEntry(rel, e.name)) continue;
        if (e.isDirectory()) walk(abs);
        else if (e.isFile() && !isRebuilt(abs, dataOnly, dictText)) out.push({ abs, rel });
      }
    };
    walk(root);
    return out;
  };

  // ── Backup NLP data ────────────────────────────────────────────────────────────────────────
  ipcMain.handle('nlpdata:backup', async (_e, opts) => {
    const dataOnly = !(opts && opts.dataOnly === false);
    const lf = !!(opts && opts.lf);
    const dictText = !!(opts && opts.dicts === 'text');               // 'dump' (default): database dump, 'text': the dictionary files as text
    if (busy) return { ok: false, error: 'A backup or restore is already running.' };
    const medscanDir = getStore().get('medscanDir');
    if (!medscanDir || !fs.existsSync(medscanDir)) return { ok: false, error: 'The Elsevier NLP installation directory is not configured (Settings → Elsevier).' };
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const sv = await dialog.showSaveDialog(getMainWindow(), {
      title: 'Backup NLP data', defaultPath: path.join(getStore().get('lastNlpDataDir') || app.getPath('documents'), `NLPdata_${stamp}${dataOnly ? '_data' : ''}${lf ? '_lf' : ''}.zip`),
      filters: [{ name: 'NLP data backup', extensions: ['zip'] }],
    });
    if (sv.canceled || !sv.filePath) return { ok: false, canceled: true };
    const zipPath = sv.filePath;
    try { getStore().set('lastNlpDataDir', path.dirname(zipPath)); } catch { }
    const dumpTmp = path.join(path.dirname(zipPath), `.nlpdata_${Date.now()}.${DUMP_NAME}`);   // next to the zip: the space is needed there anyway
    busy = true;
    const t0 = Date.now();
    try {
      if (dictText) {
        // the text files must match the database: write them again from it first (Database -> Deploy dictionaries)
        send(1, 'Exporting the dictionaries as text files (Database → Deploy dictionaries)…');
        const carts = listCartridgesIn(medscanDir);
        if (!carts.length) throw new Error('No cartridges (*.bin folders) found in ' + medscanDir);
        const dp = await deployDicts({ cartridges: carts, medscanDir });
        if (!dp || !dp.ok) throw new Error('Deploy of the dictionaries failed: ' + ((dp && dp.error) || 'unknown error'));
        send(1, 'Dictionary text files are up to date.');
      } else {
        send(1, 'Backing up the database (dictionaries)…');
        const bk = await dbBackup({ outPath: dumpTmp });
        if (!bk.ok) throw new Error('Database backup failed: ' + (bk.error || 'unknown error'));
        send(1, `Database backup done: ${(fs.statSync(dumpTmp).size / 1048576).toFixed(0)} MB, ${Number(bk.totalRows || 0).toLocaleString()} rows.`);
      }

      send(2, `Listing the files of ${medscanDir} …`);
      const files = listFiles(medscanDir, dataOnly, dictText);
      send(2, `${lf ? 'LF line endings in ' + [...LF_EXT].join(' ') + ' files. ' : ''}${files.length.toLocaleString()} files (${dataOnly ? 'data only: no compiled batches, no .exe' : 'without deployed dictionaries and compiled batches'}; never .log .cmd .bat .zip, _relation_backups).`);

      // term-control files that exist more than once with the same content: stored once
      const seen = new Map(), shared = [];
      let kept = [];
      for (const f of files) {
        if (!isTermControl(f.abs)) { kept.push(f); continue; }
        const key = path.basename(f.abs).toLowerCase() + '|' + await sha256(f.abs);
        const first = seen.get(key);
        if (!first) { const e = { name: path.basename(f.abs), stored: f.rel.split(path.sep).join('/'), sha256: key.split('|')[1], copies: [] }; seen.set(key, e); shared.push(e); kept.push(f); }
        else first.copies.push(f.rel.split(path.sep).join('/'));
      }
      const copies = shared.reduce((n, e) => n + e.copies.length, 0);
      if (copies) send(2, `${copies} duplicate term-control file(s) (same name and content in several cartridges) are stored once; Restore copies them back.`);
      files.length = 0; files.push(...kept);

      send(3, 'Writing ' + zipPath + ' …');
      const archiver = require('archiver');
      const out = fs.createWriteStream(zipPath);
      const zip = archiver('zip', { zlib: { level: 1 }, forceZip64: true });
      const finished = new Promise((res, rej) => { out.on('close', res); out.on('error', rej); zip.on('error', rej); });
      zip.pipe(out);
      // archiver 4.x writes size 0 / CRC 0 into the zip directory for a compressed in-memory entry (WinRAR then shows empty files); a stream entry gets the right values
      const addText = (data, opts) => zip.append(require('stream').Readable.from([Buffer.isBuffer(data) ? data : Buffer.from(data)]), opts);
      if (!dictText) zip.file(dumpTmp, { name: DUMP_NAME, store: true });                                         // already gzip
      addText(JSON.stringify({ format: 1, dataOnly, lf, dictionaries: dictText ? 'text' : 'dump', createdAt: new Date().toISOString(), medscanDir, files: files.length, host: require('os').hostname(), termControl: { tables: TERM_CONTROL_TABLES, files: shared } }, null, 2), { name: 'manifest.json' });
      if (copies) {                                                                                  // Linux / manual restore: the script puts the omitted copies back
        const NL = String.fromCharCode(10), q = (x) => "'" + x.replace(/'/g, "'\"'\"'") + "'";
        const sh = ['#!/bin/sh', '# Run in the folder that holds nlp-install/: copies the term-control files that are stored once in this backup into every place that needs them', 'set -e', 'cd nlp-install'];
        for (const e of shared) for (const c of e.copies) sh.push('mkdir -p ' + q(path.posix.dirname(c)), 'cp -f ' + q(e.stored) + ' ' + q(c));
        addText(sh.join(NL) + NL, { name: 'expand_shared_files.sh', mode: 0o755 });
      }
      let n = 0;
      for (const f of files) {
        const name = ROOT + '/' + f.rel.split(path.sep).join('/');
        const buf = lf ? lfBuffer(f.abs) : null;
        if (buf) addText(buf, { name, mode: 0o644 }); else zip.file(f.abs, { name, mode: 0o644 });   // '/' separators and unix permissions: unzip on Linux gives normal files
        if (++n % 2000 === 0) send(3, `${n.toLocaleString()} of ${files.length.toLocaleString()} files queued…`);
      }
      zip.on('progress', (p) => { if (p.entries.processed % 1000 === 0) send(3, `${p.entries.processed.toLocaleString()} of ${p.entries.total.toLocaleString()} files written, ${(p.fs.processedBytes / 1048576).toFixed(0)} MB…`); });
      await zip.finalize();
      await finished;
      const mb = (fs.statSync(zipPath).size / 1048576).toFixed(0);
      send(4, `Backup ready: ${zipPath} (${mb} MB, ${Math.round((Date.now() - t0) / 60000)} min).`);
      return { ok: true, path: zipPath, sizeMb: Number(mb), files: files.length, dataOnly, lf, dicts: dictText ? 'text' : 'dump' };
    } catch (e) {
      send(0, 'ERROR: ' + e.message);
      try { fs.rmSync(zipPath, { force: true }); } catch { }
      return { ok: false, error: e.message };
    } finally {
      try { fs.rmSync(dumpTmp, { force: true }); } catch { }
      busy = false;
    }
  });

  // ── Restore NLP data ───────────────────────────────────────────────────────────────────────
  ipcMain.handle('nlpdata:restore', async () => {
    if (busy) return { ok: false, error: 'A backup or restore is already running.' };
    const win = getMainWindow();
    const medscanDir = getStore().get('medscanDir');
    if (!medscanDir) return { ok: false, error: 'The Elsevier NLP installation directory is not configured (Settings → Elsevier).' };
    const op = await dialog.showOpenDialog(win, {
      title: 'Restore NLP data', defaultPath: getStore().get('lastNlpDataDir') || app.getPath('documents'),
      properties: ['openFile'], filters: [{ name: 'NLP data backup', extensions: ['zip'] }],
    });
    if (op.canceled || !op.filePaths[0]) return { ok: false, canceled: true };
    const zipPath = op.filePaths[0];
    try { getStore().set('lastNlpDataDir', path.dirname(zipPath)); } catch { }
    const unzipper = require('unzipper');
    let dir;
    try { dir = await unzipper.Open.file(zipPath); } catch (e) { return { ok: false, error: 'Cannot read the zip file: ' + e.message }; }
    const dumpEntry = dir.files.find(f => f.path === DUMP_NAME);
    const rootOf = (p) => [ROOT, ...OLD_ROOTS].find(r => p.startsWith(r + '/'));
    const medFiles = dir.files.filter(f => f.type === 'File' && rootOf(f.path));
    const hasDump = !!dumpEntry;
    if (!medFiles.length) return { ok: false, error: `${path.basename(zipPath)} is not an NLP data backup (no ${ROOT}/ files).` };
    const ask = await dialog.showMessageBox(win, {
      type: 'warning', title: 'Restore NLP data', buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: hasDump ? 'Replace the dictionary database and the NLP files with the backup?' : 'Replace the NLP files with the backup?',
      detail: `${path.basename(zipPath)}\n\n` + (hasDump
        ? `1. The dictionary database is emptied and reloaded from the backup (edits made since the backup are lost).\n2. ${medFiles.length.toLocaleString()} files are copied into ${medscanDir}; files with the same name are replaced (Rules.msgrep, macros, ini files …).\n3. The dictionaries are deployed from the database into the cartridges.\n4. All patterns are recompiled (can take a long time).`
        : `This backup has no database dump: the dictionaries are text files in it.\n1. The database is not changed.\n2. ${medFiles.length.toLocaleString()} files, dictionaries included, are copied into ${medscanDir}; files with the same name are replaced.\n3. All patterns are recompiled (can take a long time).`),
    });
    if (ask.response !== 0) return { ok: false, canceled: true };
    busy = true;
    const t0 = Date.now();
    const dumpTmp = path.join(app.getPath('temp'), `nlpdata_restore_${Date.now()}.${DUMP_NAME}`);
    try {
      if (hasDump) {
        send(1, 'Extracting the database backup…');
        await new Promise((res, rej) => dumpEntry.stream().pipe(fs.createWriteStream(dumpTmp)).on('finish', res).on('error', rej));
        send(1, 'Restoring the database (Database → Restore from backup)…');
        const rs = await dbRestore({ filePath: dumpTmp });
        if (!rs.ok) throw new Error('Restore of the dictionaries failed: ' + (rs.error || 'unknown error'));
        send(1, 'Database restored.');
        try { fs.rmSync(dumpTmp, { force: true }); } catch { }
      } else send(1, 'This backup has no database dump (dictionaries exported as text files): the database is not changed.');

      send(2, `Copying ${medFiles.length.toLocaleString()} files into ${medscanDir} …`);
      fs.mkdirSync(medscanDir, { recursive: true });
      const base = path.resolve(medscanDir) + path.sep;
      let n = 0;
      for (const f of medFiles) {
        const dest = path.resolve(medscanDir, ...f.path.slice(rootOf(f.path).length + 1).split('/'));
        if (!dest.startsWith(base)) continue;                                                     // never write outside the installation directory
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        await new Promise((res, rej) => f.stream().pipe(fs.createWriteStream(dest)).on('finish', res).on('error', rej));
        if (++n % 1000 === 0) send(2, `${n.toLocaleString()} of ${medFiles.length.toLocaleString()} files copied…`);
      }
      send(2, `${n.toLocaleString()} files copied.`);
      // term-control files that the backup stores once: put the copies where the manifest says
      try {
        const mf = dir.files.find(f => f.path === 'manifest.json');
        const man = mf ? JSON.parse((await mf.buffer()).toString('utf8')) : null;
        let c = 0;
        for (const e of (man && man.termControl && man.termControl.files) || []) {
          const src = path.resolve(medscanDir, ...e.stored.split('/'));
          if (!src.startsWith(base) || !fs.existsSync(src)) continue;
          for (const cp of e.copies || []) {
            const dest = path.resolve(medscanDir, ...cp.split('/'));
            if (!dest.startsWith(base)) continue;
            fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); c++;
          }
        }
        if (c) send(2, `${c} term-control file copies restored from the files stored once.`);
      } catch (e) { send(2, 'Warning: the shared term-control files could not be expanded: ' + e.message); }

      const cartridges = listCartridgesIn(medscanDir);
      if (!cartridges.length) throw new Error('No cartridges (*.bin folders) found in ' + medscanDir + ' after the copy.');
      if (hasDump) {
        send(3, 'Deploying the dictionaries into the cartridges (Database → Deploy dictionaries)…');
        const dp = await deployDicts({ cartridges, medscanDir });
        if (!dp || !dp.ok) throw new Error('Deploy of the dictionaries failed: ' + ((dp && dp.error) || 'unknown error'));
        send(3, 'Dictionaries deployed.');
      } else send(3, 'Dictionary text files were copied from the backup; no deploy.');

      send(4, 'Recompiling all patterns (Patterns → Recompile all)…');
      const rc = await require('./relationBuilder').recompileAll(cartridges.map(c => c.path), {
        progress: (p) => { if (p && p.type === 'done') send(4, `${p.cartridge}: ${p.ok ? 'done' : 'FAILED - ' + p.message} (${p.done} of ${p.total})`); },
      });
      if (!rc.ok) throw new Error(`Recompile all: ${rc.failed} of ${rc.total} cartridges failed (${(rc.results || []).filter(x => !x.ok).slice(0, 3).map(x => `${x.cartridge}: ${x.message}`).join('; ')})`);
      send(5, `Restore finished (${Math.round((Date.now() - t0) / 60000)} min).`);
      return { ok: true, files: n };
    } catch (e) {
      send(0, 'ERROR: ' + e.message);
      return { ok: false, error: e.message };
    } finally {
      try { fs.rmSync(dumpTmp, { force: true }); } catch { }
      busy = false;
    }
  });
};
