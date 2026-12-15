#!/bin/sh
# SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
PROJECT=$(CDPATH= cd "$(dirname "$0")" && pwd)
exec node "$PROJECT/launcher.mjs" start
