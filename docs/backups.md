# Backups

The project is on Supabase's free plan, which keeps no backups we can restore.
These are taken by hand.

```bash
npm run backup
```

Each run makes a folder in `~/545-backups/` holding:

- `database.dump`: a `pg_dump` (custom format) of the app's tables, the sign-in
  accounts and the migration history.
- `files/`: club logos, and the target photos saved to the server before December
  2026. A database dump does not include them. Newer target photos are only on the
  athletes' own devices and are in no backup.
- `contents.txt`: what is in the dump.

`npm run backup -- --check` tests the tools without copying any athlete data.

It needs `pg_dump` (`brew install libpq`) and a signed-in, linked Supabase CLI.

## Looking after them

- Run one at least weekly while athletes are logging, and before applying a
  migration.
- Keep a second copy somewhere other than the same computer, encrypted. They hold
  names, email addresses and training records, some of them juniors'.
- Delete them after three months. The privacy policy promises this: a deleted
  account, or anything else an athlete deleted, lives on in them until then.
- Never put one in this repository, which is public.

## Restoring

**This has not been rehearsed.** Try it into a spare project before relying on it.

1. Create a new Supabase project and link it: `npx supabase link --project-ref <new>`.
2. Build the tables from the repository: `npx supabase db push`.
3. Load the accounts, then the data, with triggers off so rows arrive as they
   were. `$DB` is the new project's connection string from the dashboard.

   ```bash
   export PGOPTIONS='-c session_replication_role=replica'
   pg_restore --data-only --no-owner -d "$DB" -n auth -t users -t identities database.dump
   pg_restore --data-only --no-owner -d "$DB" -n public database.dump
   ```

4. Upload the files:

   ```bash
   npx supabase storage cp -r --linked --experimental files/target-photos ss:///
   npx supabase storage cp -r --linked --experimental files/club-logos ss:///
   ```

5. A restore brings back accounts deleted since that backup was taken. Delete
   any you know of again.
6. Set up Google sign-in on the new project, and give Netlify its URL and key.
