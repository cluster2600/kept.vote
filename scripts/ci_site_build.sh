#!/usr/bin/env bash
# Workers Builds: rebuild the site data from data/*.json and load it into D1.
# Started after a main-branch change or by hand (see DEPLOY.md,
# "Automatic builds"). The deploy command then uploads the Worker.
set -euo pipefail

python -m pip install --quiet --disable-pip-version-check -r requirements.txt
# --lang all: every locale with a committed translation memory
# (translations/<lang>.json) is published; the others fall back to the source.
PYTHONUTF8=1 python build_d1.py --lang all
# Reconcile profile totals, review metadata and withdrawals before any D1 write.
PYTHONUTF8=1 python scripts/review_queue.py
# The strings the translation workflow should translate (docs/SCOUT.md).
PYTHONUTF8=1 python translate.py --export-source d1/build/translation_source.sql

cd frontend
npm ci --no-audit --no-fund
# Schema (idempotent) + seed: the seed switches the site to the new data
# version in one statement, so readers never see a half-loaded dataset.
npm run db:remote
npx wrangler d1 execute kept-vote-harvest --remote -c ../d1/wrangler.harvest.jsonc --yes \
  --file ../d1/build/translation_source.sql
