@echo off
cd /d "%~dp0"
set "AGENT_NICHE=anime edit"
set "AGENT_VIDEOS_PER_RUN=1"
set "AGENT_PRIVACY=public"
set "AGENT_PUBLISH_TOP=1"
set "EDITOR_AI=cloud"
set "PATH=%~dp0tools\node;%~dp0tools\venv\Scripts;%PATH%"
echo. >> agente.log
echo ==== %date% %time% ==== >> agente.log
"%~dp0tools\node\node.exe" "%~dp0node_modules\typescript\bin\tsc" -p tsconfig.agent.json >> agente.log 2>&1
"%~dp0tools\node\node.exe" "%~dp0.agent-build\scripts\agent.js" >> agente.log 2>&1
