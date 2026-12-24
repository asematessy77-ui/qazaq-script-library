#!/usr/bin/env bash
# Восстановление в ПУСТУЮ базу и пустой каталог: scripts/restore.sh var/backups/qsl-ДАТА
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && [ -z "${DATABASE_URL:-}" ] && { set -a; . ./.env; set +a; }
src="${1:?Укажите копию без расширения, например var/backups/qsl-20260101-030000}"; files="${STORAGE_DIR:-var/files}"
if [ -n "$(psql -Atc "select 1 from pg_tables where schemaname='public' limit 1" "${DATABASE_URL:?}")" ]; then echo "База не пуста, остановлено" >&2; exit 1; fi
mkdir -p "$files"; if [ -n "$(ls -A "$files")" ]; then echo "Каталог $files не пуст, остановлено" >&2; exit 1; fi
pg_restore --no-owner --exit-on-error --single-transaction --dbname="$DATABASE_URL" "$src.dump"
tar -xzf "$src.files.tar.gz" -C "$files"
echo "Восстановлено"
