#!/usr/bin/env bash
# Workers Builds: rebuild the site data from data/*.json and load it into D1.
# Runs on every push to main that touches the site or its data (see DEPLOY.md,
# "Automatic builds"). The deploy command then uploads the Worker.
set -euo pipefail

python -m pip install --quiet --disable-pip-version-check -r requirements.txt
PYTHONUTF8=1 python build_d1.py

cd frontend
npm ci --no-audit --no-fund
# Schema (idempotent) + seed: the seed switches the site to the new data
# version in one statement, so readers never see a half-loaded dataset.
npm run db:remote
