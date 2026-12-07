# Restore (Disaster Recovery)

Code is on GitHub (`release/production-launch`). Database backups are **encrypted** and stored locally at `C:\RoleplayWorlds\data\backups` (not in git — they contain user data).

## Encrypted backup restore

1. Get the latest backup file: `C:\RoleplayWorlds\data\backups\roleplay-<timestamp>.sqlite.enc`
2. Decrypt with the `BACKUP_ENCRYPTION_KEY` (64 hex chars, from `.env` / supervisor env):
   ```bash
   # openssl example (adjust to your cipher; see server backup code)
   openssl enc -d -aes-256-cbc -in roleplay-<ts>.sqlite.enc -out roleplay.sqlite -pass pass:<KEY>
   ```
3. Verify integrity:
   ```bash
   sqlite3 roleplay.sqlite "PRAGMA integrity_check;"
   ```
4. Replace the live DB (stop server first):
   ```bash
   cp roleplay.sqlite /c/RoleplayWorlds/app/server/data/roleplay.sqlite
   ```
5. Restart server; health check should return 200.

## Code restore from git

```bash
git clone https://github.com/thokfoot/roleplayworlds.git
cd roleplayworlds
git checkout release/production-launch
cd server && npm install
```

Then re-apply `.env` (gitignored) and re-run `ops/supervisor.ps1`.

## Notes

- Backups run every 6h, keep 14 (`BACKUP_DIR`).
- `BACKUP_ENCRYPTION_KEY` is required in production; without it backups are not encrypted.
- Off-machine restore drill requires a second machine (not available currently); the procedure above is the documented recovery path.
