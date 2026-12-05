'use strict';
// "Create installer" (Database screen) and the first-start setup of an installed copy.
//
// Create installer (development machine):  database backup (dictionaries.nlpdb.gz) + the cartridges of the MEDSCAN folder WITHOUT the deployed
//   dictionary files (msdata/xfdata/gsdata dictionaries) and WITHOUT any compiled *batch file (.grbatch .rgbatch .rsbatch .msbatch .xrbatch .cobatch) + the app  ->  one per-user setup .exe (electron-builder, NSIS: no administrator rights).
// First start of the installed app:  the user chooses the MEDSCAN folder (default: MEDSCAN inside the installation folder), the cartridges are copied there,
//   the dictionaries are restored from the backup into the (empty, embedded) database and deployed (exported + compiled) into the cartridges.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { BrowserWindow, shell } = require('electron');

const APP_DIR   = path.join(__dirname, '..', '..');                 // C:\NLPmanager\app
const STAGE     = path.join(APP_DIR, 'installer-build');
const OUT_DIR   = path.join(APP_DIR, 'installer-out');
const TEMPLATE  = 'medscan-template';
const DUMP_NAME = 'dictionaries.nlpdb.gz';

// ctx: { app, dialog, getStore, getMainWindow, dbBackup(opts), dbRestore(opts), deployDicts(opts), listCartridgesIn(dir), DEPLOY_FILE_MAP }
module.exports = function setupInstaller(ctx) {
  const { app, ipcMain, dialog, getStore, getMainWindow, dbBackup, dbRestore, deployDicts, listCartridgesIn, DEPLOY_FILE_MAP } = ctx;
  const deployed = DEPLOY_FILE_MAP.map(m => String(m.file).toLowerCase());
  const DICT_DIRS = new Set(['msdata', 'xfdata', 'gsdata']);

  // a file the deploy step writes again (dictionary export) or compiles from the exported dictionaries
  const isDeployedFile = (p) => {
    const b = path.basename(p).toLowerCase();
    if (/batch$/.test(b)) return true;                                                           // every compiled batch (.grbatch .rgbatch .rsbatch .msbatch .xrbatch .cobatch): rebuilt by Recompile All / Deploy
    if (!DICT_DIRS.has(path.basename(path.dirname(p)).toLowerCase())) return false;
    return deployed.some(f => b === f || b.endsWith('.' + f));                                    // <Organism>.curNames.tab.e, xwords.tab ...
  };
  const copyFilter = (root) => (src) => {
    const rel = path.relative(root, src);
    if (!rel) return true;
    const top = rel.split(path.sep)[0], b = path.basename(src);
    if (top.toLowerCase() === 'dictionarybackup' || /^_(tmp|restore)/i.test(top) || b.toLowerCase() === '_relation_backups') return false;
    if (/^dict_compile_errors/i.test(b) || /^comp_.*\.log$/i.test(b) || / - copy(\.|$)/i.test(b)) return false;
    let st; try { st = fs.statSync(src); } catch { return false; }
    return st.isDirectory() || !isDeployedFile(src);
  };

  const run = (cmd, args, cwd, onLine) => new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, shell: true, windowsHide: true });
    const feed = (d) => String(d).split(/\r?\n/).forEach(l => { if (l.trim()) onLine(l); });
    p.stdout.on('data', feed); p.stderr.on('data', feed);
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve() : reject(new Error(`${cmd} ${args[0] || ''} exited with code ${code}`)));
  });

  // ── Create installer ───────────────────────────────────────────────────────────────────────
  let creating = false;
  ipcMain.handle('installer:create', async () => {
    const win = getMainWindow();
    const send = (step, msg) => { try { win.webContents.send('installer:progress', { step, msg }); } catch {} };
    if (creating) return { ok: false, error: 'An installer is already being created.' };
    if (app.isPackaged) return { ok: false, error: 'The installer can be created only from the development copy of the app (it needs the sources and electron-builder).' };
    const medscanDir = getStore().get('medscanDir');
    if (!medscanDir || !fs.existsSync(medscanDir)) return { ok: false, error: 'The Elsevier NLP (MEDSCAN) folder is not configured (Settings → Elsevier).' };
    creating = true;
    const t0 = Date.now();
    try {
      send(1, 'Cleaning the staging folder…');
      fs.rmSync(STAGE, { recursive: true, force: true });
      fs.mkdirSync(STAGE, { recursive: true });

      send(2, 'Backing up the database (dictionaries)…');
      const bk = await dbBackup({ outPath: path.join(STAGE, DUMP_NAME) });
      if (!bk.ok) throw new Error('Database backup failed: ' + (bk.error || 'unknown error'));
      send(2, `Database backup done: ${(fs.statSync(path.join(STAGE, DUMP_NAME)).size / 1048576).toFixed(0)} MB, ${Number(bk.totalRows || 0).toLocaleString()} rows.`);

      send(3, 'Copying the cartridges without the deployed dictionaries (msdata / xfdata stay empty)…');
      await fs.promises.cp(medscanDir, path.join(STAGE, TEMPLATE), { recursive: true, filter: copyFilter(medscanDir) });

      send(4, 'Building the screens (vite build)…');
      await run('npx', ['vite', 'build'], APP_DIR, l => send(4, l));

      send(5, 'Writing the installer configuration…');
      const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
      const b = JSON.parse(JSON.stringify(pkg.build || {}));
      b.directories = { output: 'installer-out' };
      b.files = [...(b.files || []), 'dist/renderer/**/*', '!installer-build/**', '!installer-out/**'];
      b.extraResources = [
        ...(b.extraResources || []),
        { from: 'db', to: 'db' },                                                                    // schema.sql is read from resources\db
        { from: `installer-build/${TEMPLATE}`, to: TEMPLATE },
        { from: `installer-build/${DUMP_NAME}`, to: `installer/${DUMP_NAME}` },
      ];
      b.win = { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'build/icon.ico', requestedExecutionLevel: 'asInvoker' };   // NSIS per-user setup (.exe): installs under %LOCALAPPDATA%Programs, no administrator rights (an .msi asks for them)
      b.nsis = { ...(b.nsis || {}), oneClick: true, perMachine: false, allowElevation: false, runAfterFinish: true, createDesktopShortcut: true, createStartMenuShortcut: true, artifactName: 'NLPmanager-Setup-${version}-user.${ext}' };
      delete b.msi;
      b.appId = b.appId || 'com.elsevier.nlpmanager';                          // per user: the app can write next to itself (MEDSCAN, caches)
      const electronDist = path.join(APP_DIR, 'node_modules', 'electron', 'dist');
      if (fs.existsSync(electronDist)) b.electronDist = electronDist;                                // no download of Electron
      fs.writeFileSync(path.join(STAGE, 'builder.json'), JSON.stringify(b, null, 2));

      send(6, 'Building the per-user setup .exe (electron-builder + NSIS; the first run downloads NSIS) …');
      fs.rmSync(OUT_DIR, { recursive: true, force: true });
      await run('npx', ['electron-builder', '--win', 'nsis', '--x64', '--config', path.join('installer-build', 'builder.json')], APP_DIR, l => send(6, l));

      const msi = fs.existsSync(OUT_DIR) ? fs.readdirSync(OUT_DIR).find(f => /^NLPmanager-Setup.*\.exe$/i.test(f)) : null;
      if (!msi) throw new Error('electron-builder finished but no setup .exe file was created in ' + OUT_DIR);
      const msiPath = path.join(OUT_DIR, msi);
      const mb = (fs.statSync(msiPath).size / 1048576).toFixed(0);
      // success: only the setup .exe is needed — remove the staging folder and the other build output (win-unpacked, builder-debug.yml ...); after a failure they stay for diagnosis
      send(7, 'Removing the temporary build files…');
      try { fs.rmSync(STAGE, { recursive: true, force: true }); } catch (e) { send(7, 'Could not remove ' + STAGE + ': ' + e.message); }
      for (const f of fs.readdirSync(OUT_DIR)) {
        if (f === msi) continue;
        try { fs.rmSync(path.join(OUT_DIR, f), { recursive: true, force: true }); } catch (e) { send(7, 'Could not remove ' + f + ': ' + e.message); }
      }
      send(7, `Installer ready: ${msiPath} (${mb} MB, ${Math.round((Date.now() - t0) / 60000)} min).`);
      try { shell.showItemInFolder(msiPath); } catch {}
      return { ok: true, path: msiPath, sizeMb: Number(mb) };
    } catch (e) {
      send(0, 'ERROR: ' + e.message);
      return { ok: false, error: e.message };
    } finally {
      creating = false;
    }
  });

  // ── First start of an installed copy ───────────────────────────────────────────────────────
  function progressWindow() {
    const w = new BrowserWindow({ width: 560, height: 190, resizable: false, minimizable: false, maximizable: false, closable: false, autoHideMenuBar: true, title: 'NLPmanager setup', webPreferences: { sandbox: true } });
    w.setMenuBarVisibility(false);
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="font:14px Segoe UI,sans-serif;margin:24px;background:#1b1b2b;color:#ddd"><h3 style="margin:0 0 14px">Setting up NLPmanager</h3><div id="t">Starting…</div><div style="margin-top:14px;color:#999;font-size:12px">This takes several minutes. Please keep the app open.</div></body>'));
    return { set: (t) => { try { w.webContents.executeJavaScript(`document.getElementById('t').textContent=${JSON.stringify(t)}`); } catch {} }, close: () => { try { w.setClosable(true); w.destroy(); } catch {} } };
  }

  async function firstRun() {
    const template = path.join(process.resourcesPath || '', TEMPLATE);
    const dump = path.join(process.resourcesPath || '', 'installer', DUMP_NAME);
    const store = getStore();
    if (!app.isPackaged || store.get('installerSetupDone') || !fs.existsSync(template) || !fs.existsSync(dump)) return;
    const win = getMainWindow();

    // free space: MEDSCAN (cartridges + the deployed dictionaries + the compiled batches: about 19 GB on the development PC) and the database (pg-data, about 11 GB there; it lives in the user's AppData)
    const GB = 1024 ** 3;
    const hasCarts = (dir) => { try { return listCartridgesIn(dir).length > 0; } catch { return false; } };            // the folder already holds cartridges: only the template files are added / replaced (about 1 GB), not a new 20 GB installation
    const hasDb = () => fs.existsSync(path.join(app.getPath('userData'), 'pg-data'));                            // an existing database is emptied and refilled: about 4 GB at most, not a new 12 GB one
    let NEED_MEDSCAN = 20 * GB, NEED_DB = 12 * GB;
    const freeOf = async (p) => {                                                                       // free bytes of the drive that holds p (the nearest existing parent), null when unknown
      for (let d = path.resolve(p); ; d = path.dirname(d)) {
        try { const st = await fs.promises.statfs(d); return Number(st.bavail) * Number(st.bsize); } catch { if (path.dirname(d) === d) return null; }
      }
    };
    const spaceProblem = async (dir) => {
      NEED_MEDSCAN = (hasCarts(dir) ? 1 : 20) * GB; NEED_DB = (hasDb() ? 4 : 12) * GB;
      const dbDir = app.getPath('userData');
      const a = await freeOf(dir), b = await freeOf(dbDir);
      const root = (p) => path.parse(path.resolve(p)).root.toLowerCase();
      const fmt = (x) => (x / GB).toFixed(1) + ' GB';
      if (a === null || b === null) return '';                                                          // cannot be measured: do not block
      if (root(dir) === root(dbDir)) return a < NEED_MEDSCAN + NEED_DB ? `Drive ${root(dir)}: ${fmt(a)} free, about ${fmt(NEED_MEDSCAN + NEED_DB)} needed (cartridges + database).` : '';
      const out = [];
      if (a < NEED_MEDSCAN) out.push(`${dir}: ${fmt(a)} free, about ${fmt(NEED_MEDSCAN)} needed for the cartridges.`);
      if (b < NEED_DB) out.push(`${dbDir}: ${fmt(b)} free, about ${fmt(NEED_DB)} needed for the database.`);
      return out.join('\n');
    };

    // 1. where are the cartridges (MEDSCAN) to live?
    let target = path.join(path.dirname(process.execPath), 'MEDSCAN');
    for (;;) {
      const r = await dialog.showMessageBox(win, {
        type: 'question', title: 'NLPmanager setup', buttons: ['Use this folder', 'Choose another folder…', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
        message: 'Where should the Elsevier NLP installation (MEDSCAN: cartridges, dictionaries, patterns) be placed?',
        detail: `${target}\n\nAbout 20 GB of disk space is needed there (cartridges, deployed dictionaries, compiled patterns) and about 12 GB more for the database in ${app.getPath('userData')}. The dictionaries are restored, deployed and the patterns recompiled (several minutes).`,
      });
      if (r.response === 2) return;                                                                     // asked again at the next start
      if (r.response === 0) {
        const problem = await spaceProblem(target);
        if (!problem) break;
        const w = await dialog.showMessageBox(win, { type: 'warning', title: 'NLPmanager setup', buttons: ['Choose another folder…', 'Continue anyway', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true, message: 'There may not be enough free disk space.', detail: problem });
        if (w.response === 2) return;
        if (w.response === 1) break;
      }
      const c = await dialog.showOpenDialog(win, { title: 'Folder for the Elsevier NLP installation (MEDSCAN)', defaultPath: target, properties: ['openDirectory', 'createDirectory'] });
      if (!c.canceled && c.filePaths[0]) target = c.filePaths[0];
    }

    // 2. cartridges already in that folder: replace their files (Rules.msgrep, macros, ini files ...) with the installer's, or keep them?
    //    The template holds no dictionaries and no compiled batches, so those are never replaced; they are rebuilt by the steps below.
    let overwrite = false;
    if (hasCarts(target)) {
      const o = await dialog.showMessageBox(win, { type: 'question', title: 'NLPmanager setup', buttons: ['Overwrite with the installer files', 'Keep my existing files', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
        message: 'This folder already contains cartridges.',
        detail: `${target}

Overwrite: every pattern, macro and ini file that is in the installer (Rules.msgrep, All_patterns.msgrep, DictionaryMacros.msgrep, ttkconf.ini, locscan.ini ...) replaces the file with the same name here. Files that are not in the installer, the dictionaries and the compiled batches stay; the batches are recompiled afterwards.

Keep: only files that are missing here are added.` });
      if (o.response === 2) return;
      overwrite = o.response === 0;
    }

    const pw = progressWindow();
    try {
      pw.set('Copying the cartridges to ' + target + ' …');
      fs.mkdirSync(target, { recursive: true });
      await fs.promises.cp(template, target, { recursive: true, force: overwrite, errorOnExist: false });
      store.set('medscanDir', target);

      pw.set('Restoring the dictionaries into the database …');
      const rs = await dbRestore({ filePath: dump });
      if (!rs.ok) throw new Error('Restore of the dictionaries failed: ' + (rs.error || 'unknown error'));

      pw.set('Deploying the dictionaries (export + compile into the cartridges) …');
      const cartridges = listCartridgesIn(target);
      const dp = await deployDicts({ cartridges, medscanDir: target });
      if (!dp || !dp.ok) throw new Error('Deploy of the dictionaries failed: ' + ((dp && dp.error) || 'unknown error'));

      pw.set('Compiling the patterns (Recompile All) …');
      const rc = await require('./relationBuilder').recompileAll(cartridges.map(c => c.path), {
        progress: (p) => { if (p && p.type === 'done') pw.set(`Compiling the patterns (Recompile All): ${p.done || ''} of ${p.total || ''} …`); },
      });
      if (!rc.ok) throw new Error(`Recompile All: ${rc.failed} of ${rc.total} pattern batches failed (${(rc.results || []).filter(x => !x.ok).slice(0, 3).map(x => `${x.cartridge}/${x.batch}: ${x.message}`).join('; ')})`);

      store.set('installerSetupDone', true);
      pw.close();
      await dialog.showMessageBox(win, { type: 'info', title: 'NLPmanager setup', message: 'Setup finished.', detail: `Cartridges: ${target}\nOpen Settings → Elsevier to enter your license key.` });
    } catch (e) {
      pw.close();
      await dialog.showMessageBox(win, { type: 'error', title: 'NLPmanager setup', message: 'Setup did not finish.', detail: `${e.message}\n\nIt will be offered again at the next start.` });
    }
  }

  return { firstRun };
};
