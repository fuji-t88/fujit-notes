#!/usr/bin/env bash
# Back up the two persistent non-database volumes on the ConoHa VPS.
# PostgreSQL continues to use the existing daily 03:00 systemd backup.
set -Eeuo pipefail
umask 077

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERROR: run as root (sudo)" >&2
  exit 1
fi

backup_dir=/var/backups/fujit-notes-assets
project=fujit-notes-prod
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"

backup_volume() {
  local volume="$1" label="$2" mountpoint target temp
  # Fail rather than create an empty volume or silently back up the wrong one.
  mountpoint="$(docker volume inspect "$volume" --format '{{.Mountpoint}}')"
  if [[ -z "$mountpoint" || ! -d "$mountpoint" ]]; then
    echo "ERROR: volume missing or mount unavailable: $volume" >&2
    return 1
  fi
  target="$backup_dir/${label}-${stamp}.tar.gz"
  temp="$(mktemp "$backup_dir/.${label}-${stamp}.XXXXXX")"
  if tar -C "$mountpoint" -czf "$temp" . && tar -tzf "$temp" >/dev/null; then
    chmod 600 "$temp"
    mv -n "$temp" "$target"
    echo "Backup created and archive readable: $target"
  else
    rm -f "$temp"
    echo "ERROR: backup failed for $volume" >&2
    return 1
  fi
}

backup_volume "${project}_article-media-data" article-media
backup_volume "${project}_admin-dataprotection-keys" admin-keys

echo "Both non-database volume backups completed."
