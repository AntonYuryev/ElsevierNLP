# NLPmanager — User manual

NLPmanager extracts biological relations from text with the Elsevier NLP cartridges (or with an LLM), lets you inspect them, and maintains the dictionaries and patterns the extraction depends on. This manual walks through the screens in the order of a typical session. Installation and configuration are in the [README](../README.md).

**Contents**
1. [Concepts](#1-concepts)
2. [First start](#2-first-start)
3. [Settings](#3-settings)
4. [Reader](#4-reader)
5. [Literature](#5-literature)
6. [NLP Runner](#6-nlp-runner)
7. [Results](#7-results)
8. [Dictionary](#8-dictionary)
9. [Patterns](#9-patterns)
10. [Pipeline](#10-pipeline)
11. [Database](#11-database)
12. [Working with an LLM](#12-working-with-an-llm)
13. [Files the app creates](#13-files-the-app-creates)
14. [Tips and troubleshooting](#14-tips-and-troubleshooting)

---

## 1. Concepts

| Term | Meaning |
|---|---|
| **Elsevier NLP** | the Elsevier text-mining engine: it marks the entities (genes, diseases, small molecules …) in sentences using dictionaries |
| **Cartridge** | a folder (`Standard.bin`, `Anatomy.bin`, `DiseaseFX.bin` …) with the dictionaries, the sentence pipeline (`locscan.ini`) and the relation patterns for one domain |
| **Entity markup** | `ID{ids=text}` tokens in a sentence: the entities found by Elsevier NLP |
| **ConceptScan** | the last stage of the pipeline: it finds relations between the marked entities with the patterns of the cartridge |
| **Triplefication** | getting the relations (subject – predicate – object) from an **LLM** instead of ConceptScan; the result is written in the same form, so the patterns still apply |
| **Asserted / unasserted triple** | a triple of the LLM that a rule of the cartridge also asserts / that no rule joins |
| **RNEF** | Resnet Network Exchange Format: the XML file of entities and relations the pipeline writes |
| **Rule (allpats)** | one relation pattern folder of a cartridge; with *Rules split output* each rule writes its own RNEF |

## 2. First start

1. Start the app (`npm run start:built`, or `runNLPmanager.vbs`). The first start builds `conceptscan.exe`; a small window shows the progress.
2. Open **Settings → Elsevier** and choose the Elsevier NLP folder and the license key.
3. Open **Database** and load the dictionaries (see section 11).
4. Optional: configure an LLM (section 12).

The side bar switches between the screens; the app remembers the scroll position of each.

## 3. Settings

Five tabs (the selected tab is remembered):

| Tab | Content |
|---|---|
| **Elsevier** | *NLP Configuration* (Elsevier NLP folder, license, user dictionary, BW filter), Elsevier API credentials (ScienceDirect), Consyn credentials, SciBite CENtree |
| **NCBI** | e-mail and API key for PubMed / PubMed Central |
| **Online LLM** | provider, API Base URL, key, model, temperature, daily request limit; **Load models** reads the list from the provider |
| **Local LLM** | Ollama port, workers, timeout, context window, the answer cache, **Remote LLM server (SSH tunnel)** with saved servers |
| **LLM functions** | which LLM (local or online) answers each function of the app |

The Local LLM tab shows the live state of the port (checked every five seconds): green with the model names when Ollama answers, red with the reason (*the SSH tunnel is closed* / *the tunnel is up but Ollama does not answer*) when it does not.

**Cache.** *Cache assertions* keeps every LLM answer. The line under it shows how many answers the cache holds and its size. *Clear LLM cache now* empties it; *Clear LLM cache before each run* does it at the start of every run until the app is restarted.

**SSH tunnel.** Enter the host, user and private key (a `.ppk` key uses PuTTY's plink, any other key Windows' `ssh.exe`), **Save as …**, **Connect tunnel**. The saved tunnel is reconnected at every start.

## 4. Reader

The Reader shows a document with the entities highlighted and the relations found in it.

**File tab**
- Enter a web address (for example a PubMed Central article) and **Load**, or **Upload file…** for a local file (HTML, PDF, text). Pages are shown in a sandbox; scripts do not run.
- **Bookmarked / Bookmarks** keep the articles you return to.

**NLP tab** — choose the cartridges and how the triples are produced (the ConceptScan stage of Elsevier NLP, or an LLM: local model or online provider). The pipeline runs for every chosen cartridge, several at a time.

**Results below the document**
- **Entities** — all entities found; **Relations** — relations asserted by the rules; **Asserted triples** — LLM triples a rule also asserts; **Unasserted triples** — LLM triples no rule joins (candidates for new patterns).
- *Only unique triples* counts each triple once. The bar chart groups the unasserted triples by the types of their entities (`Protein → Disease`); **Show all pairs** lists every pair, **Matrix** shows the type-by-type table; the filter box finds a pair.
- Highlighted sentences carry a badge (*N asserted triples · M unasserted triples · K relations*); hover shows the triples and the rules that assert the relations.

**Progress line.** *finding the relations: 8 of 8 cartridges … LLM triples: 5,025 of 5,025 sentences answered (100%) … sentences per cartridge (answered/asked): …*. The number of sentences is the sum over the cartridges; a sentence counts in a cartridge only when it holds two or more entities that a relation frame of that cartridge can use. Sentences answered from the cache are counted as answered at once.

**Stop** ends the run and all its processes.

## 5. Literature

Downloads the full text of articles to a folder (the *Download Location*) as files for the NLP Runner.
- **Search Configuration** — a named search (PubMed / PubMed Central / ScienceDirect) with its query.
- **Atom feed URL** — an Elsevier feed; **Login to Consyn** with the credentials of Settings to fetch the batches of a user automatically.
- The progress bar shows the articles saved.

## 6. NLP Runner

Runs the cartridges over many files.

1. **Input** — files or a folder (`.ms` input files; files with conceptscan triples are `.cs`).
2. **Cartridges** — tick one or more; **Max parallel cartridges** (default 2; more is faster but uses more memory).
3. **Output directory** — where the RNEF files and the logs go.
4. Options: **BW Filter Files**, **Extract co-occurrence**, **Create intermediate files** (keep the staged `.msxml` / `.cs` files), **Keep intermediate .msxml file**, **Rules split output** (one RNEF per rule; always on for LLM runs).
5. **Triplefication** — *ConceptScan* or an LLM. For an LLM the panel shows the model and the prompt (editable per cartridge) and the cache controls.
6. **Run**. The *Execution Log* shows every step and warning; the progress line shows *sentences answered, cartridges finished, sentences per second, time left*.

**Output.** For every input and cartridge an RNEF file (`<input>.<cartridge>.<rule>.rnef`) and a log file (`<input>.<cartridge>.log`). A cartridge's files appear as soon as that cartridge is finished, not at the end of the run. An RNEF is written to a temporary `.part` file and renamed when complete; the log warns when a finished file does not end with `</batch>`.

**Stop** ends all processes of the run and removes the unfinished files.

If the LLM is unreachable, the run stops after three failed attempts with *"the LLM is not reachable at …"*.

## 7. Results

Opens RNEF files (from a run, or **Open**) and shows relations, entities and the sentences behind them with their DOI / PMID references. Filter by relation type or node, search, and export. The Reader can send its relations here as an in-memory RNEF.

## 8. Dictionary

The Dictionary Manager edits the aliases of the Elsevier NLP dictionaries stored in the database.
- Search by alias or ID; add, change and delete aliases and their node types.
- **Import** tab-delimited files `ID<TAB>Alias<TAB>NodeType` (empty ID = new entry; the node type is the display name or the RNEF type); **Export to Files** writes the database back to the cartridge `msdata/` and `xfdata/` folders.
- Conflicts (the same alias for different entities) are shown and can be resolved by hand or with the LLM (*LLM functions*).
- Greek letters are converted to Latin; tokenization follows Elsevier NLP.

## 9. Patterns

Lists the pattern files (`grdata`) of every cartridge, opens them in a built-in editor (or your text editor), tests a pattern on a sentence (the sentence is first run through the cartridge's pipeline) and suggests patterns for a sentence or a triple, with the LLM if one is configured.

## 10. Pipeline

Type or paste a sentence, choose a cartridge and run it through the stages of its pipeline (entity recognition, glue stages, ConceptScan). Each stage shows its markup; **diff** shows what a stage changed. Useful for finding out why a relation was or was not found.

## 11. Database

Maintenance of the dictionary database (embedded PostgreSQL):
- **Deploy dictionaries** — write the database dictionaries to the cartridge folders; **Restore dictionaries from deployed dictionaries / from dictionaries backup / from database backup** — load them back.
- **Backup Database / Restore** a complete database backup file.
- **Compress Database**, **Deduplicate Aliases**, **Retokenize Aliases**, **Clean ObjectNames**.
- *Per-table details* shows the number of rows of each table.

Take a backup before a restore or a clean-up.

## 12. Working with an LLM

1. Make the model available: Local LLM (Ollama on this computer, or through the SSH tunnel) or Online LLM (provider, base URL, key, model).
2. Settings → **LLM functions**: choose which LLM answers each function.
3. Reader / NLP Runner: choose *Triplefication* by the LLM.

**Cache.** The same question (model, prompt, sentence) is never asked twice: the answer comes from the cache file. All cartridges of a run share their questions, so a sentence several cartridges need is sent once. The answers of a first run can differ slightly between runs of the model; after that, every rerun uses the stored answers and gives identical results. To ask everything again use *Clear LLM cache*.

**Limits.** A daily or rate limit of the provider (HTTP 429) is retried twice; a sentence that still fails is skipped and counted in the warnings. Check the provider's limits before a large run.

**Privacy.** An online LLM receives the sentences of your documents. Use the Local LLM for confidential text.

## 13. Files the app creates

| Where | What |
|---|---|
| `%APPDATA%\nlpmanager\config.json` | settings (including credentials; not encrypted) |
| `%APPDATA%\nlpmanager\pg-data\` | the database |
| `%APPDATA%\nlpmanager\conceptscan_llm_cache.sqlite` | the LLM answer cache |
| `%TEMP%\nlpmanager-llm\` | temporary prompt files and the per-run question dictionary |
| output directory | RNEF files and `.log` files of the Runner |

## 14. Tips and troubleshooting

- **0 sentences answered, or a closed port** — the LLM is not reachable; Settings → Local LLM shows why.
- **Run seems stuck** — press Stop; make sure no `conceptscan.exe` stays in the Task Manager before rebuilding it.
- **Different counts between runs** — see *Cache* in section 12.
- **An RNEF file looks incomplete** — read the cartridge's `.log`; a stopped run leaves no partial file.
- More in the README's *Troubleshooting* and *Security notes*.
