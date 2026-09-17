# Assemble deployment

## Render (recommended for the current SQLite MVP)
Create a **Web Service**, not a Static Site.
- Root Directory: leave blank if this repository is used as-is
- Build Command: `npm install`
- Start Command: `npm start`
- Add `ADMIN_EMAIL` with your admin email
- Add a strong `JWT_SECRET`

The repository root contains `server.js`, `package.json`, and `public/`.

## Vercel
Import this repository as a Vercel project and keep Root Directory at the repository root. `vercel.json` routes requests to the Express app.

Important: this MVP uses SQLite (`better-sqlite3`). Vercel's serverless environment is not a good production database for this app because local filesystem writes are not a durable database. Use Render or move the database to PostgreSQL for production.


### Open Mode locations
Open Mode includes state/UT and city filters. The city selector loads a 1,220-city India dataset in the browser and falls back to common cities when the dataset source is unavailable. Users are asked for their region and city when enabling Open Mode; the location is added to the start of their bio.
