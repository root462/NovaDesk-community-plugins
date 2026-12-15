#!/bin/zsh
# SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
PROJECT="${0:A:h}"
exec node "$PROJECT/launcher.mjs" start
