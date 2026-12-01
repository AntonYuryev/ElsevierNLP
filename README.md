# NLPmanager

**A desktop application (Electron + React) for running, inspecting and maintaining the Elsevier NLP (natural-language-processing) pipeline: it extracts biological relations from text with Elsevier NLP cartridges (or with a Large Language Model), shows them in an interactive Reader and Results viewer, and manages the dictionaries and patterns behind them.** It reads files, web pages, PDFs and literature downloads (PubMed, PubMed Central, ScienceDirect, Elsevier Consyn), writes RNEF (Resnet Network Exchange Format) files, keeps the Elsevier NLP dictionaries in a built-in PostgreSQL database, and can use a local (Ollama) or an online LLM for the triple extraction, the pronoun resolution and several editing helpers.

> 📘 **Documentation**
> - [User manual](docs/USER_MANUAL.md): every screen, step by step
> - [Functional requirements (FRD)](NLPmanager%20FRD.docx)

### Screenshots

<!-- screenshots:start -->
| | |
|---|---|
| **CENtree Connector** | **Dictionary Manager** |
| ![CENtree Connector](Screenshots/CENtreeConnector.png) | ![Dictionary Manager](Screenshots/DictionaryManager.png) |
| **Download Literaure** | **LLMfunctiona** |
| ![Download Literaure](Screenshots/DownloadLiteraure.png) | ![LLMfunctiona](Screenshots/LLMfunctiona.png) |
| **NLPrunner** | **Pattern Editor** |
| ![NLPrunner](Screenshots/NLPrunner.png) | ![Pattern Editor](Screenshots/PatternEditor.png) |
| **Pipeline Cartridges** | **Pipeline Steps** |
| ![Pipeline Cartridges](Screenshots/PipelineCartridges.png) | ![Pipeline Steps](Screenshots/PipelineSteps.png) |
| **Reader** | **Result Viewer** |
| ![Reader](Screenshots/Reader.png) | ![Result Viewer](Screenshots/ResultViewer.png) |
<!-- screenshots:end -->

---

## Project files

```
NLPmanager/
├── README.md                    this file
├── docs/
│   └── USER_MANUAL.md           the user manual
├── runNLPmanager.vbs            Windows launcher: downloads the newest code from GitHub, then starts the app
├── github-upload.js             uploads the changed source files to the GitHub repository (see "Releasing to GitHub")
├── github-download.js           downloads the changed source files from GitHub (used by runNLPmanager.vbs)
├── htmltext.py                  HTML -> msxml converter, deployed to the cartridges by the app
├── NLPfilters/                  saved NLP filter configurations (e.g. SSc-ILD)
├── Screenshots/                 screenshots of the main screens
├── app/                         the Electron application
│   ├── package.json             dependencies and npm scripts
│   ├── index.html, vite.config.js
│   ├── SETUP.md                 short setup notes
│   ├── src/
│   │   ├── main/                Electron main process (Node.js)
│   │   │   ├── main.js          IPC handlers, Elsevier NLP pipeline runner, database, literature download, Reader
│   │   │   ├── preload.js       the bridge between the screens and the main process (window.api)
│   │   │   ├── llmTriple.js     Local LLM / SSH tunnel helpers, environment of conceptscan_llm
│   │   │   ├── rnefParser.js    streaming RNEF parser
│   │   │   ├── relationBuilder.js, macroFix.js, sdxmlToMsxml.js, centree.js
│   │   ├── renderer/            React screens: Reader, Literature, NLP Runner, Results, Dictionary,
│   │   │   │                    Patterns, Pipeline, Database, Settings
│   │   │   ├── App.jsx, main.jsx, styles.css
│   │   │   ├── screens/  components/  utils/
│   │   └── shared/              code used by both processes (tokenizer, LLM function table)
│   ├── db/                      schema.sql and the migration scripts of the dictionary database
│   ├── scripts/                 start-built.js (build + start), prepare-llm.js (builds conceptscan.exe),
│   │                            setup-progress.ps1 (progress window of the first start)
└── conceptscan_llm/             conceptscan.exe replacement that gets the relations from an LLM
    ├── conceptscan.py           the program (Ollama, OpenAI-compatible gateways, Amazon Bedrock)
    ├── conceptscan_frames.py, conceptscan_mapping.py, conceptscan_version.py
    └── build.cmd                builds dist/conceptscan.exe with PyInstaller
```

Not in the repository (kept local; see `.gitignore`): the Elsevier NLP installation and its cartridges (the installation folder, `*.bin/`), `node_modules/`, build output, logs, and every file with credentials (`GithubToken.txt`, the app's settings file).

---

## Prerequisites

**Operating system.** Windows 10/11 (the Elsevier NLP executables, the launcher and the build scripts are Windows programs).

**Node.js 20.19+ (22 LTS recommended)** with npm. The app uses Electron 44 and Vite 8; Node's built-in `node:sqlite` is used to read the LLM cache.

**Elsevier NLP.** The Elsevier NLP installation (its command-line programs) with its cartridge folders (`Standard.bin`, `Anatomy.bin`, `DiseaseFX.bin` …) and a **license key**. Elsevier NLP is proprietary and is **not** part of this repository.

**Python 3.12 (only to build `conceptscan.exe`).** The LLM triple extraction runs through `conceptscan_llm`, built once with PyInstaller. `npm run start:built` does it automatically on the first start (a progress window shows the stages); a Python launcher (`py -3`) or `python` must be on the PATH.

**PostgreSQL.** Nothing to install: an embedded PostgreSQL (the `embedded-postgres` package, port 5433, bound to this computer) keeps the dictionaries in `%APPDATA%\nlpmanager\pg-data`.

**Optional, depending on what you use:**
- **A Large Language Model** for the Reader's and the Runner's triplefication: either a local **Ollama** server (this computer, or a GPU server reached through an SSH tunnel; models such as `llama3.1:8b`), or an online provider with an OpenAI-compatible API (OpenAI, a company gateway, vLLM, LM Studio …) or Amazon Bedrock.
- **Windows OpenSSH client** (`ssh.exe`, an optional Windows feature) for an OpenSSH key, or **PuTTY `plink.exe`** for a `.ppk` key, to reach a remote Ollama server.
- **Network access** for literature download (NCBI PubMed / PubMed Central, ScienceDirect, Consyn) and CENtree.
- Credentials for those services (NCBI e-mail / API key, Elsevier API key, Consyn user, CENtree token), entered in **Settings**.

---

## Installation

```powershell
git clone https://github.com/AntonYuryev/ElsevierNLP.git
cd ElsevierNLP\app
npm install
```

Without git, download the code with `node github-download.js` (needs a GitHub token in `GithubToken.txt` only for a private repository).

Build and start (screens and `conceptscan.exe` are prepared in parallel; the first start takes a few minutes):

```powershell
npm run start:built
```

Other ways to run:

| Command | What it does |
|---|---|
| `npm run start:built` | builds the screens (Vite), makes sure `conceptscan.exe` is up to date, starts the app |
| `npm run dev` | development mode: Vite dev server + Electron with hot reload |
| `npm start` | starts Electron on the screens that were built before |
| `npm run build:llm` | rebuilds `conceptscan.exe` (the LLM program) |
| `npm run build` | installer: builds `conceptscan.exe`, the screens, and the Electron package (`app/dist`) |

---

## Configuration

All settings are in the **Settings** screen, on five tabs. They are stored per user in `%APPDATA%\nlpmanager\config.json` (see *Security notes*).

### First-time setup

1. **Elsevier tab → NLP Configuration:** choose the **Elsevier NLP installation folder** (the one that contains the cartridge `.bin` folders) and enter the **Elsevier NLP license key**.
2. **Database screen:** the embedded database starts with the app. Use **Deploy dictionaries / Restore dictionaries from deployed dictionaries** to load the dictionaries of the cartridges into the database the first time.
3. **Online LLM tab** (optional): choose a provider, enter the API Base URL, the key and the model (**Load models** lists them).
4. **Local LLM tab** (optional): set the tunnel port (default 11434). For a remote Ollama server fill **Remote LLM server (SSH tunnel)** (host, user, private key), **Save**, **Connect tunnel**. The app reconnects the saved tunnel at every start. **Check port / Load models** shows whether Ollama answers.
5. **LLM functions tab:** choose, for every function of the app (Reader pronouns, pattern suggestions, dictionary editing …), whether the local or the online LLM answers.
6. **NCBI tab / Elsevier tab:** the credentials of the literature sources you use.

### LLM settings that matter

| Setting (Settings → Local LLM) | Meaning |
|---|---|
| `max_workers` | sentences asked in parallel (default 4) |
| `timeout` | seconds per request (default 300) |
| Context window | `num_ctx` of the local model (default 4096) |
| Cache assertions | on by default: a question (model, prompt, sentence) is asked once and answered from the cache later |
| Max cache size (MB) | the oldest answers are deleted over this size (default 1024; 0 = no limit) |
| Clear LLM cache before each run | not stored; off again after every restart |

The cache is one SQLite file, `%APPDATA%\nlpmanager\conceptscan_llm_cache.sqlite`, shared by the Reader, the NLP Runner and the Pipeline screen. All cartridges of a run share their questions, so a question is sent to the LLM once even when several cartridges need it. The Settings tab shows the number of cached answers.

---

## Starting the app

Normal start from `C:\NLPmanager\app`:

```powershell
npm run start:built
```

**`runNLPmanager.vbs`** (double-click) first downloads the files that are newer on GitHub (`github-download.js`) and then starts the app with `npm run start:built`. By default the downloaded files **replace** the local ones. On a development computer create an empty file named `keep-local-changes.txt` next to the script: the files you edited are then kept (the log `download.log` lists them as *KEPT LOCAL*, and files changed on both sides as *CONFLICT*).

The app closes its SSH tunnel when it quits. **Stop** in the Reader and the NLP Runner ends all processes of the run.

---

## Feature overview

| Screen | Feature |
|---|---|
| **Reader** | Opens a web page (PubMed Central, publisher pages), a PDF or a local file and highlights the entities Elsevier NLP finds. Shows the relations of the text by cartridge: *Entities*, *Relations*, *Asserted triples*, *Unasserted triples*, with a top-pairs / matrix view of the entity-type pairs and pop-ups with the rules behind each relation. Triples can come from the ConceptScan stage of Elsevier NLP or from an LLM; the progress line shows the sentences answered per cartridge. Bookmarks for articles. |
| **Literature** | Downloads articles for a search or an Atom feed (PubMed / PubMed Central / ScienceDirect; Consyn batches) to a folder as text files ready for the Runner. |
| **NLP Runner** | Runs the Elsevier NLP pipeline (entity recognition → glue → ConceptScan → pattern rules) on many files with one or several cartridges in parallel. Output: an RNEF file per input and cartridge (and per rule when *Rules split output* is on), plus a log file for each cartridge. Options: BW filter files, co-occurrence extraction, intermediate files, number of parallel cartridges. **Triplefication** lets an LLM (local or online) replace ConceptScan. Per-cartridge RNEF files appear as soon as the cartridge is finished. |
| **Results** | Browses RNEF files: relations, entities, sentences with the references (DOI / PMID), filters by type or node, export. |
| **Dictionary** | The Dictionary Manager: search, add, edit, import and export aliases of the Elsevier NLP dictionaries (tab files), conflict checks, LLM-assisted editing. |
| **Patterns** | Browses and edits the pattern files (`grdata`) of the cartridges, tests a pattern on a sentence, suggests patterns (with the LLM). |
| **Pipeline** | Runs one sentence through every stage of a cartridge (entity recognition, glue, ConceptScan) and shows the markup of each step, with a diff between steps. |
| **Database** | Maintenance of the dictionary database: backup, restore, compress, deduplicate and retokenize aliases, clean ObjectNames, deploy the dictionaries to the cartridge folders, per-table statistics. |
| **Settings** | The five tabs described above. |

---

## LLM triplefication (conceptscan_llm)

`conceptscan_llm/conceptscan.py` is a drop-in replacement for the `conceptscan.exe` of Elsevier NLP. It reads the same records, asks the LLM **one question per sentence** (the sentence, its marked-up target entities, the prompt of the cartridge) and writes the answer as the same *pseudo-sentences* (`#Main`, `#NPRel`), so the patterns of the cartridges work unchanged. A second question resolves pronouns.

- **Backends:** Ollama, OpenAI-compatible gateways, Amazon Bedrock.
- **Cache:** every answer is stored the moment it arrives; reruns of the same text are answered from the cache.
- **One question once:** the cartridges of a run share one dictionary of the questions; with the cache off the run uses a temporary file for the same purpose.
- **Unreachable server:** after three failed connection attempts the whole run stops at once with the message *"the LLM is not reachable at …"* (no waiting for thousands of failures). Settings checks the port every five seconds and shows a closed tunnel in red.
- **Rate limits:** a request answered with HTTP 429 / 5xx is retried twice; a sentence that still fails is skipped with a warning.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `npm install` fails | Use Node.js 20.19+ and run it in `C:\NLPmanager\app`; delete `node_modules` and try again. |
| First start is slow | `conceptscan.exe` is being built (Python needed). The progress window shows the stage; details in `app/prepare-llm.log`. |
| Rebuilding `conceptscan.exe` says *Access is denied* | A `conceptscan.exe` process is still running; stop the run (or close the app) and rebuild. |
| Settings shows a red *port 11434 is closed* | The SSH tunnel is closed or Ollama is not running. Settings → Local LLM → **Connect tunnel** (or start Ollama), then **Check port / Load models**. |
| A Reader / Runner run shows "0 sentences answered" | The LLM does not answer (see above). The run stops after three failed attempts with the reason. |
| Same article, different numbers on the first and the second run | The first run's answers are stored in the cache; the later runs reuse the same answers and give identical numbers. |
| A run left an unfinished `.part` file | A stopped run deletes it; RNEF files are written as `.part` and renamed only when complete. A file that does not end with `</batch>` is reported in the log. |
| `runNLPmanager.vbs` overwrote my edits | Create `keep-local-changes.txt` next to the script (see *Starting the app*). |
| Database does not start | Port 5433 is in use, or a second copy of the app runs. Close it; the data is in `%APPDATA%\nlpmanager\pg-data`. |
| Settings are lost or wrong | They are in `%APPDATA%\nlpmanager\config.json`; a copy of the folder moves them to another computer. |

---

## Releasing to GitHub

The repository is updated with **`github-upload.js`** (Node.js only, no git needed). It uploads the **changed** files (compared by git blob SHA) with the GitHub Contents API and remembers the state in `.github-sync.json`.

```powershell
cd C:\NLPmanager
node github-upload.js --dry-run     # lists what would be uploaded
node github-upload.js               # uploads the changed files
```

- **Token:** a GitHub personal access token with the `repo` scope, put (one line) in `GithubToken.txt` next to the script. That file is never uploaded and is ignored by `.gitignore`.
- **What is uploaded:** only the entries of `ALLOW_LIST` in `github-upload.js` (the `app` sources, `conceptscan_llm` sources, `docs`, `README.md`, the launcher scripts, `NLPfilters`, `htmltext.py`); `SKIP_PATHS` leaves out build output, the virtual environment and samples. Everything else is ignored.
- **Before the first public release:**
  1. Run the secret scan below on the files that will be published.
  2. Create the **public** repository empty and upload to it with the script. Do **not** publish a repository whose history ever held a secret: deleting a file does not remove it from the history, and GitHub's secret scanning (and the provider's) flags it. Start a fresh repository instead.
  3. Revoke and replace any token or API key that was ever committed.
- **Downloading:** `github-download.js` fetches the changed files (`--force` replaces locally edited ones). The launcher `runNLPmanager.vbs` runs it before every start.

Quick secret scan of the files that will be uploaded (should print nothing):

```powershell
Select-String -Path (Get-ChildItem app\src, conceptscan_llm, docs, *.js, *.vbs, *.md -Recurse -File -ErrorAction SilentlyContinue).FullName `
  -Pattern 'ghp_[A-Za-z0-9]{20,}','github_pat_[A-Za-z0-9_]{20,}','AIza[0-9A-Za-z_\-]{30,}','sk-[A-Za-z0-9]{20,}','AKIA[0-9A-Z]{16}','-----BEGIN [A-Z ]*PRIVATE KEY'
```

---

## Security notes

- **Credentials are stored in plain text.** The settings file `%APPDATA%\nlpmanager\config.json` (electron-store, not encrypted) holds the Elsevier NLP license, the LLM API key, the NCBI / Elsevier / Consyn / CENtree credentials and the path of the SSH key. Protect your Windows profile (disk encryption, no shared accounts); never copy that file into a repository or send it to others. An installed app shares the file with every program that runs as the same user.
- **Nothing secret in the repository.** Keys are never written into source files, command lines or logs: the LLM key goes to `conceptscan.exe` only through its environment. The GitHub token lives in `GithubToken.txt` (ignored, never uploaded). The SSH **private key stays where it is**: only its path is stored (keep it outside the NLPmanager folder).
- **The embedded database is local.** PostgreSQL listens on `localhost:5433` only, with a fixed internal account (`nlpmanager`). Any local program can connect; do not put confidential data in it, and do not expose the port (no port forwarding / firewall rule).
- **The Reader loads untrusted web pages.** They are shown in a sandboxed frame (scripts removed, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`); a page cannot reach the file system or the app's settings.
- **LLM traffic.** The sentences of your documents are sent to the LLM you choose. With an online provider they leave your computer; for confidential text use the Local LLM. Review the provider's data terms first.
- **SSH tunnel.** Uses the key of your choice (`BatchMode`, `StrictHostKeyChecking=accept-new` for `ssh.exe`; plink needs the host key cached once). The tunnel is closed when the app quits.
- **Licensed content.** Elsevier NLP, its cartridges and dictionaries are proprietary and must not be published; `.gitignore` excludes the installation folder and `*.bin/`.
- **Leaked a secret?** Revoke it at the provider immediately (GitHub token, Google / Gemini key, …), then clean up. Rewriting history is not enough once a repository was public.
- **Updates.** `runNLPmanager.vbs` runs code downloaded from the configured repository at every start. Only point it at a repository you control.
