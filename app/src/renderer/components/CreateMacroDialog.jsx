import React, { useEffect, useState } from 'react';
import FloatingDialog from './FloatingDialog';

// "Create macro": a new $MACRO goes into one of the cartridge's macro files. The files the pattern being edited already includes come first.
// A file directly in grdata is common to all cartridges (each has its own copy): "Add to all cartridges" appends the macro to the copy of every cartridge.
// editName: edit that existing macro instead (name and file are fixed, the definition is read from the file; "all cartridges" changes the copies that still have the same definition)
export default function CreateMacroDialog({ api, cartPath, cartName, patternText, relationName, initialBody = '', hasSelection = false, editName = '', standalone = false, onAdded, onClose }) {
  const [name, setName] = useState('$');
  const [body, setBody] = useState(initialBody || '[ ]');
  const [files, setFiles] = useState(null);
  const [file, setFile] = useState('');
  const [all, setAll] = useState(true);
  const [putIn, setPutIn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [orig, setOrig] = useState(null);                       // edit: { body, file, topLevel }
  const [newName, setNewName] = useState(null);                 // edit: the name typed in the Rename row (null = row closed)
  const [recomp, setRecomp] = useState(null);                   // edit: null | { busy } | { result } — the "Recompile" run

  useEffect(() => {
    let live = true;
    if (editName) {
      api.macroInfo({ cartPath, name: editName }).then(r => {
        if (!live) return;
        if (r.ok === false) { setError(r.error); setFiles([]); return; }
        setName(r.info.name); setBody(r.info.body); setFile(r.info.file); setOrig(r.info); setFiles([]);
      }).catch(e => { if (live) { setError(e.message); setFiles([]); } });
      return () => { live = false; };
    }
    api.macroFiles({ cartPath, text: patternText, relationName }).then(r => {
      if (!live) return;
      if (r.ok === false) { setError(r.error); setFiles([]); return; }
      const list = r.files || [];
      setFiles(list);
      const first = list.find(f => f.included && f.topLevel) || list.find(f => f.included) || list[0];
      if (first) setFile(first.file);
    }).catch(e => { if (live) { setError(e.message); setFiles([]); } });
    return () => { live = false; };
  }, []);

  // spell-check of the definition: the words are separated by white space, a comma / semicolon outside double quotes is a typo
  const outsideQuotes = (t) => t.split('"').filter((_, i) => i % 2 === 0).join(' ');
  const commas = /[,;]/.test(outsideQuotes(body));
  const fixCommas = () => setBody(body.split('"').map((p, i) => (i % 2 === 0 ? p.replace(/[,;]+/g, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\[ /g, '[').replace(/ \]/g, ']') : p)).join('"'));
  const picked = (files || []).find(f => f.file === file);
  const topLevel = editName ? !!orig?.topLevel : !!picked?.topLevel;

  const add = async () => {
    setBusy(true); setError(null);
    try {
      const r = editName
        ? await api.editMacro({ cartPath, file, name, body: body.trim(), original: orig?.body, allCartridges: all && topLevel })
        : await api.addMacro({ cartPath, file, name: name.trim(), body: body.trim(), allCartridges: all && topLevel });
      if (r.ok === false) throw new Error(r.error);
      setDone(r.result);
      onAdded(name.trim(), editName || standalone ? false : putIn, !!editName);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const rename = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.renameMacro({ cartPath, file, name, newName: newName.trim(), allCartridges: all && topLevel });
      if (r.ok === false) throw new Error(r.error);
      setDone(r.result);
      onAdded(name, false, true, newName.trim());
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  // Recompile: only the batches whose pattern folders use this macro (in rules, pattern sets, or through other macros).
  //   1. the PLAN: how many batches, which, and about how long (from the last run: seconds per MB of batch, kept in localStorage)  2. Start  3. progress: bar, done / total, elapsed, time left, the batch running now, failures at once
  const RATE_KEY = 'nlpm.macroRecompileSecPerMB';
  const fmtDur = (ms) => { const sec = Math.max(0, Math.round(ms / 1000)); if (sec < 60) return Math.max(5, Math.round(sec / 5) * 5) + ' s'; const m = Math.floor(sec / 60), r = sec % 60; return m >= 10 ? m + ' min' : m + ' min ' + String(Math.round(r / 10) * 10 % 60).padStart(2, '0') + ' s'; };
  const fmtMB = (b) => (b / 1048576).toFixed(b >= 10 * 1048576 ? 0 : 1) + ' MB';
  const savedRate = () => { const v = Number(localStorage.getItem(RATE_KEY)); return v > 0 ? v : null; };
  const [tick, setTick] = useState(0);
  useEffect(() => { if (recomp?.stage !== 'running') return; const t = setInterval(() => setTick(x => x + 1), 1000); return () => clearInterval(t); }, [recomp?.stage]);

  const recompile = async (cartridges) => {                                 // step 1: the plan
    setRecomp({ stage: 'planning' });
    try {
      const r = await api.macroRecompilePlan({ cartPath, name, allCartridges: all && topLevel, cartridges });
      if (r.ok === false) throw new Error(r.error);
      setRecomp({ stage: 'plan', ...r.result, carts: cartridges });
    } catch (e) { setRecomp({ stage: 'error', error: e.message }); }
  };
  const startRun = async () => {                                            // step 2: run it
    const p = recomp;
    setRecomp({ stage: 'running', total: p.plan.length, done: 0, failed: 0, doneBytes: 0, totalBytes: p.totalBytes, running: [], failures: [], startedAt: Date.now() });
    const off = api.onMacroRecompileProgress((e) => {
      if (e.type === 'start') setRecomp(r => r && r.stage === 'running' ? { ...r, running: [...r.running, e.cartridge + ' ' + (e.batch || e.prefix)] } : r);
      if (e.type === 'done') setRecomp(r => r && r.stage === 'running' ? { ...r, done: e.done, doneBytes: e.doneBytes, failed: r.failed + (e.ok ? 0 : 1), running: r.running.filter(x => x !== e.cartridge + ' ' + (e.batch || e.prefix)), failures: e.ok ? r.failures : [...r.failures, { cartridge: e.cartridge, batch: e.batch || e.prefix, message: e.message }] } : r);
    });
    try {
      const r = await api.macroRecompileRun({ cartPath, name, allCartridges: all && topLevel, cartridges: p.carts });
      if (r.ok === false) throw new Error(r.error);
      const res = r.result;
      if (res.doneBytes > 0 && res.seconds > 0 && !res.cancelled) { try { localStorage.setItem(RATE_KEY, String(res.seconds / (res.doneBytes / 1048576))); } catch { } }
      setRecomp({ stage: 'finished', result: res });
    } catch (e) { setRecomp({ stage: 'error', error: e.message }); }
    off();
  };
  const etaText = (r) => {                                                  // time left = (time per MB of batch so far) x (MB left): a big batch weighs more than a small one
    const elapsed = Date.now() - r.startedAt;
    if (r.doneBytes <= 0) { const rate = savedRate(); return 'elapsed ' + fmtDur(elapsed) + (rate ? ' — about ' + fmtDur(Math.max(0, rate * r.totalBytes / 1048576 * 1000 - elapsed)) + ' left (estimate from the last run)' : ' — estimating the time left…'); }
    const left = elapsed / r.doneBytes * (r.totalBytes - r.doneBytes);
    return 'elapsed ' + fmtDur(elapsed) + ' — about ' + fmtDur(left) + ' left (done at ' + new Date(Date.now() + left).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ')';
  };
  const planList = (plan) => {
    const by = {}; for (const j of plan) (by[j.cartridge] = by[j.cartridge] || []).push(j);
    return Object.entries(by).map(([c, js]) => <div key={c} className="text-xs" style={{ marginBottom: 2 }}><b>{c}</b>: {js.map((j, i) => <span key={i}>{i > 0 && ', '}<code>{j.batch || j.prefix}</code> <span className="text-muted">({j.folders.join(', ')}; {fmtMB(j.bytes)})</span></span>)}</div>);
  };
  const recompView = !recomp ? null
    : recomp.stage === 'planning' ? <div className="text-xs text-muted" style={{ marginBottom: 8 }}>Looking for the pattern folders that use {name} …</div>
    : recomp.stage === 'error' ? <div className="text-danger" style={{ marginBottom: 8, whiteSpace: 'pre-wrap' }}>{recomp.error}</div>
    : recomp.stage === 'plan' ? <div style={{ marginBottom: 8, padding: 8, border: '1px solid var(--border)', borderRadius: 6 }}>
        {recomp.plan.length === 0
          ? <div>No pattern folder uses <code>{name}</code> (in its rules, pattern sets or other macros) — there is nothing to recompile.</div>
          : <>
            <div style={{ marginBottom: 4 }}><b>{recomp.plan.length} batch{recomp.plan.length !== 1 ? 'es' : ''}</b> in {recomp.cartridges} cartridge{recomp.cartridges !== 1 ? 's' : ''} use <code>{name}</code> and will be recompiled ({fmtMB(recomp.totalBytes)} of batches, up to 3 cartridges at a time; the other batches are not touched):</div>
            <div style={{ maxHeight: 150, overflowY: 'auto', marginBottom: 4 }}>{planList(recomp.plan)}</div>
            <div className="text-xs" style={{ marginBottom: 6 }}>{savedRate() ? <>Estimated time: <b>about {fmtDur(savedRate() * recomp.totalBytes / 1048576 * 1000)}</b> (from the last run).</> : <>No time estimate yet — it is shown while the batches are being built.</>} A batch that fails to compile keeps its old file.</div>
          </>}
        {recomp.notes?.length > 0 && <div className="text-xs text-muted" style={{ marginBottom: 4 }}>{recomp.notes.map(n => n.cartridge + ': ' + n.note).join('; ')}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          {recomp.plan.length > 0 && <button className="btn btn-sm btn-primary" onClick={startRun}>Start recompile ({recomp.plan.length})</button>}
          <button className="btn btn-sm btn-secondary" onClick={() => setRecomp(null)}>{recomp.plan.length ? 'Not now' : 'OK'}</button>
        </div>
      </div>
    : recomp.stage === 'running' ? <div style={{ marginBottom: 8, padding: 8, border: '1px solid var(--border)', borderRadius: 6 }} data-tick={tick}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
          <b style={{ flex: 1 }}>Recompiling {name}: {recomp.done} of {recomp.total} batches done{recomp.failed ? ', ' + recomp.failed + ' failed' : ''}</b>
          <button className="btn btn-sm btn-secondary" title="No new batch is started; the batch being built now is finished" onClick={() => api.macroRecompileCancel()}>Stop</button>
        </div>
        <progress value={recomp.doneBytes} max={Math.max(1, recomp.totalBytes)} style={{ width: '100%', height: 8 }} />
        <div className="text-xs" style={{ marginTop: 3 }}>{etaText(recomp)}</div>
        {recomp.running.length > 0 && <div className="text-xs text-muted" style={{ marginTop: 3 }}>building now: {recomp.running.join(', ')}</div>}
        {recomp.failures.map((x, i) => <div key={i} className="text-xs text-danger" style={{ marginTop: 3, whiteSpace: 'pre-wrap' }}>✗ <b>{x.cartridge}</b> <code>{x.batch}</code> — {x.message}</div>)}
      </div>
    : <div style={{ marginBottom: 8, maxHeight: 240, overflowY: 'auto' }}>
        <div style={{ color: recomp.result.ok ? 'var(--success, #a6e3a1)' : 'var(--danger, #f38ba8)', marginBottom: 4 }}>
          {recomp.result.ok ? '✓' : '⚠'} {recomp.result.cancelled ? 'Stopped — ' : ''}{recomp.result.rebuilt} of {recomp.result.plan.length} batch{recomp.result.plan.length !== 1 ? 'es' : ''} rebuilt{recomp.result.failed ? `, ${recomp.result.failed} failed` : ''} in {fmtDur(recomp.result.seconds * 1000)}.
        </div>
        {recomp.result.results.map((j, i) => <div key={i} className="text-xs" style={{ marginLeft: 4, color: j.ok ? undefined : 'var(--danger, #f38ba8)' }}>
          {j.ok ? '✓' : '✗'} <b>{j.cartridge}</b> <code>{j.batch || j.prefix}</code> <span className="text-muted">({j.folders.join(', ')}; {fmtDur(j.ms)})</span>{!j.ok && j.message ? <div style={{ whiteSpace: 'pre-wrap' }}>{j.message}</div> : null}
        </div>)}
        {recomp.result.cancelled && recomp.result.plan.length > recomp.result.results.length && <div className="text-xs text-muted" style={{ marginTop: 4 }}>Not built (stopped): {recomp.result.plan.length - recomp.result.results.length} batch(es) — press Recompile again to build the rest.</div>}
      </div>;
  const recBusy = recomp?.stage === 'planning' || recomp?.stage === 'running';
  const dirty = !!orig && body.trim().replace(/\s+/g, ' ') !== String(orig.body || '').trim().replace(/\s+/g, ' ');

  return (
    <FloatingDialog title={editName ? 'Edit macro ' + editName : 'Create macro'} width={680} dock="left">
      <div style={{ padding: 12, fontSize: 12 }}>
        {done ? <>
          <div style={{ color: 'var(--success, #a6e3a1)', marginBottom: 6 }}>✓ <code>{done.name}</code> {done.renamed ? <>renamed to <code>{done.newName}</code> (definition and {done.added.reduce((n, a) => n + (a.uses || 0), 0)} use{done.added.reduce((n, a) => n + (a.uses || 0), 0) !== 1 ? 's' : ''}) in</> : editName ? 'changed in' : 'added to'} <code>{done.file}</code> of {done.added.length} cartridge{done.added.length !== 1 ? 's' : ''}: {done.added.map(a => a.cartridge).join(', ')}.</div>
          {done.unchanged?.length > 0 && <div className="text-xs text-muted" style={{ marginBottom: 6 }}>Nothing to do in: {done.unchanged.map((s, i) => <span key={i}>{i > 0 && '; '}<b>{s.cartridge}</b> ({s.reason})</span>)}.</div>}
          {done.skipped.length > 0 && <div style={{ color: 'var(--warning, #e8a000)', marginBottom: 6 }}>Left unchanged — they differ: {done.skipped.map((s, i) => <div key={i}><b>{s.cartridge}</b> — {s.reason}</div>)}</div>}
          <div className="text-xs text-muted" style={{ marginBottom: 8 }}>A copy of each changed file is kept in <code>_relation_backups</code> (that of its cartridge; the master copy's backup is in this cartridge's folder, under <code>bin</code>).</div>
          {done.edited && recompView}
          <div style={{ display: 'flex', gap: 8 }}>
            {done.edited && <button className="btn btn-sm btn-primary" disabled={recBusy} title={`Rebuild only the batches whose patterns use ${name}, in the ${done.added.length} changed cartridge${done.added.length !== 1 ? 's' : ''}`}
              onClick={() => recompile(done.added.map(a => a.cartridge).filter(c => !/^bin \(/.test(c)))}>{recBusy ? 'Recompiling…' : 'Recompile'}</button>}
            <button className="btn btn-sm btn-secondary" onClick={onClose}>Close</button>
          </div>
        </> : <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <label style={{ width: 90 }}>Macro name</label>
            <input className="form-control" autoFocus={!editName} readOnly={!!editName} style={{ flex: 1, fontFamily: 'monospace', opacity: editName ? 0.7 : 1 }} value={name} onChange={e => setName(e.target.value.replace(/\s/g, ''))} placeholder="$NOT_CONTRACTED" />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
            <label style={{ width: 90, paddingTop: 4 }}>Definition</label>
            <textarea className="form-control" style={{ flex: 1, fontFamily: 'monospace', minHeight: 60 }} spellCheck={false} value={body} onChange={e => setBody(e.target.value)}
              placeholder={'[word "two words" $OTHER_MACRO stem~]'} />
          </div>
          {commas && <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', margin: '-4px 0 8px 98px', color: 'var(--danger, #f38ba8)' }}>
            <span style={{ flex: 1 }}>⚠ Words are separated by white space, not by commas / semicolons: <code>[word1 word2 "two words"]</code>.</span>
            <button type="button" className="btn btn-sm btn-secondary" style={{ padding: '1px 8px' }} onClick={fixCommas}>Fix</button>
          </div>}
          {editName ? <div style={{ marginBottom: 8 }}>Defined in <code>{orig ? orig.file : '…'}</code>{orig?.copies > 1 ? <span className="text-xs text-muted"> (also defined in {orig.copies - 1} other file{orig.copies > 2 ? 's' : ''} of this cartridge — only this one is changed)</span> : null}</div> : <>
          <div style={{ marginBottom: 4 }}>Add it to this file{files === null ? ' (loading…)' : ''}:</div>
          <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, marginBottom: 8 }}>
            {(files || []).map(f => (
              <label key={f.file} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '4px 8px', cursor: 'pointer', background: f.file === file ? 'var(--surface-dim, rgba(255,255,255,.06))' : 'transparent' }}>
                <input type="radio" name="macro-file" checked={f.file === file} onChange={() => setFile(f.file)} />
                <code>{f.file}</code>
                <span className="text-xs text-muted">{f.macros} macros{f.included ? ' · included by this pattern' : ''}{f.topLevel ? ' · common (top level of grdata)' : ''}</span>
              </label>
            ))}
            {files && !files.length && <div className="text-muted" style={{ padding: 8 }}>No macro file found in this cartridge.</div>}
          </div></>}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4, opacity: topLevel ? 1 : 0.5 }}>
            <input type="checkbox" checked={all && topLevel} disabled={!topLevel} onChange={e => setAll(e.target.checked)} />
            {editName ? 'Change it in all cartridges' : 'Add to all cartridges'} <span className="text-xs text-muted">{topLevel ? (editName ? '(the same file of every other cartridge and the master copy in MEDSCAN\bin is changed too, where the macro still has the old definition)' : '(the same file of every other cartridge and the master copy in MEDSCAN\bin gets the macro too)') : '(only for a file directly in grdata)'}</span>
          </label>
          {!editName && !standalone && <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <input type="checkbox" checked={putIn} onChange={e => setPutIn(e.target.checked)} />
            {hasSelection ? <>Replace the selected text in the pattern with the macro name</> : <>Insert the macro name into the pattern at the cursor</>}
          </label>}
          {editName && newName !== null && <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <label style={{ width: 90 }}>New name</label>
            <input className="form-control" autoFocus style={{ flex: 1, fontFamily: 'monospace' }} value={newName} onChange={e => setNewName(e.target.value.replace(/\s/g, ''))} placeholder="$NEW_NAME" />
            <button className="btn btn-sm btn-primary" disabled={busy || newName.trim().length < 2 || newName.trim() === name || !orig} title="Renames the definition and every use of it in the macro and pattern files (all cartridges when the box above is checked)" onClick={rename}>{busy ? 'Renaming…' : 'Rename'}</button>
            <button className="btn btn-sm btn-secondary" onClick={() => setNewName(null)}>Cancel rename</button>
          </div>}
          {error && <div className="text-danger" style={{ marginBottom: 8, whiteSpace: 'pre-wrap' }}>{error}</div>}
          {editName && recompView}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-sm btn-primary" disabled={busy || commas || !file || name.trim().length < 2 || !body.trim() || (editName && !orig)} onClick={add}>{busy ? (editName ? 'Saving…' : 'Adding…') : (editName ? 'Save' : 'Add')}</button>
            {editName && newName === null && <button className="btn btn-sm btn-secondary" disabled={busy || !orig} title="Give the macro another name: its definition and all its uses are renamed" onClick={() => setNewName(name)}>Rename…</button>}
            {editName && newName === null && <button className="btn btn-sm btn-secondary" disabled={busy || recBusy || !orig || dirty}
              title={dirty ? `Save the macro first: Recompile uses the saved files` : `Find the pattern sets and frames that use ${name} and rebuild only their batches${all && topLevel ? ' (in all cartridges)' : ''}`}
              onClick={() => recompile(null)}>{recBusy ? 'Recompiling…' : 'Recompile'}</button>}
            <button className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button>
          </div>
        </>}
      </div>
    </FloatingDialog>
  );
}
