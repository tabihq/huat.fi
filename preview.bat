@echo off
rem Builds the public site with today's data and opens it in your browser for a look before publishing.
rem Close this window when you are done.
cd /d "%~dp0"
set "PY=python"
if exist "..\.venv\Scripts\python.exe" set "PY=..\.venv\Scripts\python.exe"
"%PY%" build.py || (pause & exit /b 1)
start "" http://127.0.0.1:8790/
"%PY%" -m http.server 8790 --bind 127.0.0.1 --directory site
