# NLPmanager — Setup & Run

The full instructions are in the repository README: [../README.md](../README.md) (prerequisites, installation, configuration) and the user manual [../docs/USER_MANUAL.md](../docs/USER_MANUAL.md).

Short version (Windows, Node.js 20.19+):

```powershell
cd C:\NLPmanager\app
npm install
npm run start:built
```

Then **Settings → Elsevier**: Elsevier NLP folder and license key; **Database**: load the dictionaries. The database is embedded (no PostgreSQL installation needed).
