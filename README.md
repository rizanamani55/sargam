# Sargam Chitram Thalam

A responsive arts festival portal with a local API and persistent SQLite store for events, roster verification, registrations, results, announcements and standings.

## Run the app

Requires Node.js 22.13 or later. No package installation is needed.

```powershell
node server.mjs
```

Open <http://localhost:4174>.

The application uses a server-side SQLite database in `.data/festival.sqlite`; changes are shared by visitors using this running server and persist across restarts. Festival events, departments and initial results are seeded from `seed.json`. The student roster starts empty and must be imported by an administrator before students can sign in.

Set an administrator password before starting the server. In PowerShell:

```powershell
$env:SARGAM_ADMIN_PASSWORD = 'use-a-long-random-password'
node server.mjs
```

The administrator portal imports `.xlsx` or `.csv` rosters. Required columns are name, admission number, date of birth, department and semester. Dates of birth are normalized and stored as salted scrypt hashes; the original values are discarded after import. The app never sends date of birth to the browser's local storage.

## Connect production services

1. Create separate development and production Supabase projects.
2. Apply `supabase/migrations/0001_festival_core.sql` in the Supabase SQL editor or through the Supabase CLI.
3. Move the local API routes to a persistent production backend and connect them to Supabase. Keep service credentials on the server only.
4. Configure ETLAB only after receiving its official integration documentation and credentials. The application must not collect or store ETLAB passwords.

The local app has working server sessions and data persistence, but it is not a Vercel/Supabase deployment. The SQL migration enables RLS on every table; private tables have no browser write access. Public access is limited to active departments, open events and published results.

## Product details

- Student On-Stage limits: 5 individual, 3 group, and 8 total. Off-Stage events do not use these limits.
- Default points: individual 5 / 3 / 1; group 10 / 6 / 2.
- Equal totals share rank in the public leaderboard.
- Student sign-in checks admission number and date of birth against the imported college roster.
- Never put `SUPABASE_SERVICE_ROLE_KEY` or ETLAB secrets in browser code.

## Project structure

```text
index.html                  Portal shell
styles.css                  Responsive design system
 app.js                      Interactive festival portal
 server.mjs                  Local API and web server
supabase/migrations/        Database foundation
```
