# UIMS – University Internship Management System (Node.js + Postgres, Vercel-ready)

Arabic RTL portal in the Tanta University style. Static front-end in `public/`, serverless API in `api/[...slug].js`, data in Postgres.

## Deploy (about 5 minutes)

1. **Database** – create a free Postgres at https://neon.tech (or Supabase) and copy the connection string.
2. **Seed it** (from this folder; needs Node 20+):
   ```bash
   npm install
   cp .env.example .env      # fill DATABASE_URL, ADMIN_CODE, ADMIN_SECRET
   npm run seed              # creates the table + loads the sample dataset
   ```
3. **GitHub** – push this folder to a new repository.
4. **Vercel** – https://vercel.com/new -> import the repository -> before deploying, add the Environment Variables
   `DATABASE_URL`, `ADMIN_CODE`, `ADMIN_SECRET` (same values as `.env`) -> Deploy.
   (Or with the CLI: `npm i -g vercel && vercel --prod`.)

## Demo logins
- Student: `ahmed.hassan@fci.tanta.edu.eg` (any email in `data/seed.json`)
- IT admin: the `ADMIN_CODE` you set

## Security notes
- Admin actions require an HttpOnly signed cookie issued by `/api/admin-login`.
- Students sign in by university email only (as in the activity diagram), with no password. Add real SSO/OTP before production.
- Seat allocation runs in one SQL transaction with a row lock, so capacity can never be exceeded (first-come, first-served).
- Uploaded proof stores file name + hours only; add blob storage (Vercel Blob/S3) to keep the files themselves.
