@echo off
REM SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
REM SPDX-License-Identifier: AGPL-3.0-only
node "%~dp0launcher.mjs" stop
if errorlevel 1 pause
