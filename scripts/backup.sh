#!/usr/bin/env bash
# Копия базы и файлов: scripts/backup.sh [каталог]. Копии старше 14 дней удаляются (этот срок указан в политике конфиденциальности).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { set -a; . ./.env; set +a; }
out="${1:-var/backups}"; files="${STORAGE_DIR:-var/files}"; stamp="$(date -u +%Y%m%d-%H%M%S)"
umask 077; mkdir -p "$out" "$files"
# Сначала база, потом файлы: файл, на который ссылается база, обязательно попадёт в архив.
pg_dump --format=custom --no-owner --file="$out/qsl-$stamp.dump.part" "${DATABASE_URL:?}"
tar -czf "$out/qsl-$stamp.files.tar.gz.part" -C "$files" .
mv "$out/qsl-$stamp.dump.part" "$out/qsl-$stamp.dump"; mv "$out/qsl-$stamp.files.tar.gz.part" "$out/qsl-$stamp.files.tar.gz"
find "$out" -maxdepth 1 -name 'qsl-*' -mtime +14 -delete
echo "$out/qsl-$stamp"
