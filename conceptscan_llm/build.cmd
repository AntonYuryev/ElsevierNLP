@echo off
rem Builds conceptscan.exe (the LLM replacement, Ollama + Amazon Bedrock backends) with PyInstaller as a FOLDER into dist\ (conceptscan.exe + _internal; it starts in a fraction of a second; a single file would unpack itself at every start)
setlocal
cd /d "%~dp0"
rem the Python that makes the build environment: the Windows launcher "py -3", else "python" from the PATH
set PY=py -3
%PY% --version >nul 2>&1 || set PY=python
if not exist .venv-build\Scripts\python.exe (
  %PY% -m venv .venv-build || exit /b 1
  .venv-build\Scripts\python -m pip install pyinstaller || exit /b 1
)
.venv-build\Scripts\python -m pip install boto3 || exit /b 1
.venv-build\Scripts\python conceptscan_version.py --write || exit /b 1
.venv-build\Scripts\python -m PyInstaller --onedir --noconfirm --name conceptscan --distpath build\out --workpath build\work --specpath build\work conceptscan.py --paths . --collect-data botocore --hidden-import boto3 --hidden-import _build_info || exit /b 1
if exist dist\_internal rmdir /s /q dist\_internal
if exist dist\conceptscan.exe del /q dist\conceptscan.exe
xcopy /e /i /y build\out\conceptscan dist >nul
echo Built dist\conceptscan.exe  (a folder build: copy the whole dist folder, with _internal; the app finds it there)
