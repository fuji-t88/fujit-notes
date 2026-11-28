# Fujit Notes: media and authentication-key backups on ConoHa VPS

The existing `fujit-notes-db-backup.timer` at **03:00 JST** is unchanged.
This adds a **separate** 03:10 JST backup for the two Docker volumes introduced with article images and persistent authentication cookies:

- `fujit-notes-prod_article-media-data` — uploaded media files
- `fujit-notes-prod_admin-dataprotection-keys` — ASP.NET Core Data Protection keys (sensitive)

This is a VPS-local backup only; it does **not** replace an off-VPS backup.

## Install on the existing VPS

Run the following in the VPS SSH shell **after pulling the committed files**. This does not restart application containers.

```bash
cd /home/fujit/apps/fujit-notes
sudo install -o root -g root -m 700 ops/backup/fujit-notes-assets-backup.sh /usr/local/sbin/fujit-notes-assets-backup.sh
sudo install -o root -g root -m 644 ops/backup/fujit-notes-assets-backup.service /etc/systemd/system/fujit-notes-assets-backup.service
sudo install -o root -g root -m 644 ops/backup/fujit-notes-assets-backup.timer /etc/systemd/system/fujit-notes-assets-backup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now fujit-notes-assets-backup.timer
sudo systemctl start fujit-notes-assets-backup.service
sudo systemctl show fujit-notes-assets-backup.service -p Result -p ExecMainStatus --no-pager
sudo systemctl list-timers --all --no-pager | grep fujit-notes
sudo find /var/backups/fujit-notes-assets -maxdepth 1 -type f -printf '%f %s bytes\n' | sort
```

Expected: `Result=success`, `ExecMainStatus=0`, two `.tar.gz` archives with UTC timestamps. Files and directory are restricted to root. The script checks the Docker volumes exist before attempting an archive, and validates the `tar.gz` listing before finalizing.

## Restore drill (non-destructive)

Before relying on the backups, verify that both archives extract correctly **into a disposable directory**, not into the live volumes:

```bash
sudo mkdir -p /root/fujit-notes-restore-drill
sudo chmod 700 /root/fujit-notes-restore-drill
sudo tar -xzf /var/backups/fujit-notes-assets/ARTICLE_MEDIA_FILE.tar.gz -C /root/fujit-notes-restore-drill
```

Use actual filenames from `find`; repeat the verification into a **separate** disposable directory for the keys. Ensure the extracted keys are not printed or shared. Remove the disposable directories only after confirming the expected data is present.

## Operational notes

- The DB backup and the two asset archives are scheduled separately; they are not an atomic all-in-one snapshot. Keep the DB dump and both matching-date archives for recovery.
- **No automatic pruning is configured** until retention and free-space monitoring are deliberately chosen. Check disk usage regularly with `df -h /` and `sudo du -sh /var/backups/fujit-notes-assets`.
- Uploaded images are readable by anyone holding their public URL, including images in draft posts. Do not upload secrets.
- Data Protection keys are sensitive; do not put archives in Git, public web directories, or chat.
- A tar archive check proves readability, not business-level restoration. Test actual file retrieval and login after a controlled restore in a separate environment.
