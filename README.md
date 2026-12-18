# Attendance & Mess Manager

Daily attendance and food (breakfast, lunch, dinner) tracking for any number of employees, with a monthly mess bill. Data is stored in PostgreSQL.

## Features

- **Home**: today's status, this month's bill and the last 7 days. Click a day to open it.
- **Attendance**: mark Present / Absent / Leave / Holiday / Week Off and in-time for every employee, per date.
- **Food List**: tick breakfast, lunch, dinner per employee, per date.
- **Monthly Sheet**: attendance and food for one employee for a whole month, saved once. **Fill blank days** marks Present, and Week Off on Sundays.
- **Copy previous day**: repeat the previous day's attendance or food list, then change only what is different.
- **Mess Bill**: per person meal count and amount for any period (rates set in Settings), with Print / PDF.
- **Excel download**: attendance, food list and mess bill for any period.
- **Records**: monthly attendance summary and every saved entry, with edit and delete.
- **Documents**: upload, view, download, edit and delete important files (PDF, images, Word, Excel, TXT, CSV; max 4 MB each). Files are stored in the database.
- **Employees**: add, rename, change ID, deactivate or delete.
- **Easy to use**: works on mobile, and Ctrl+S saves the open page.
- **Login**: set `APP_PASSWORD` (and optionally `APP_USERNAME`, default `Admin`) to require a login.

## Requirements

- Node.js 18 or newer
- PostgreSQL (running locally)

## Quick start (Windows)

1. Double-click `start.bat`.
2. On first run, Notepad opens `.env`. Replace `YOUR_PASSWORD` with your PostgreSQL password and save.
3. The browser opens at http://localhost:3000. Keep the black window open while using the app.

A desktop shortcut to `start.bat` works the same way.

## Manual start

```bash
npm install
cp .env.example .env   # then set the password
npm run db:init        # creates the database and tables
npm start
```

## Deploy on Vercel

Vercel cannot reach a database on your own computer, so use a hosted PostgreSQL (for example Neon, Supabase, or Vercel Postgres).

1. Create a hosted PostgreSQL database and copy its connection string.
2. Create the tables once from your computer: put that connection string in `.env` as `DATABASE_URL`, then run `npm run db:init`. Run `npm run import -- ...` too if you want the old Excel data online.
3. On Vercel, import this GitHub repo. Framework preset: **Other** (Vercel detects the Express app in `src/server.js`).
4. In Vercel project settings, add environment variables:
   - `DATABASE_URL` = hosted connection string
   - `APP_PASSWORD` = a strong password
   - `APP_USERNAME` = login name (optional, default `Admin`)
5. Deploy.

When `db/schema.sql` changes (for example the `documents` table), run `npm run db:init` against the hosted database **before** pushing, so the live app finds the new tables.

## Import old Excel files

Supports the existing attendance sheet format (Employee Name, Employee ID, Date, Status, In-Time) and the food sheet format (one sheet per person with Date, Breakfast, Lunch, Dinner).

```bash
npm run import -- "path/to/attendance.xlsx" "path/to/food.xlsx"
```

Import attendance files first, so food sheets (named by first name) match the right employee. Employees without an ID get a `TEMP-` ID that you can change in the Employees tab.
