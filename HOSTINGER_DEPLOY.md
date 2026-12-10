# AgriLeave — Hostinger Deployment Guide (SvelteKit + MySQL)

This guide covers deploying **AgriLeave** (SvelteKit 2 + Svelte 5 + MySQL 8 / MariaDB via `@sveltejs/adapter-node`) on **Hostinger VPS** or **Hostinger Node.js Hosting**.

---

## 1. Prerequisites

- **Node.js**: `v20.x` LTS or `v22.x` LTS
- **Database**: MySQL `8.0+` or MariaDB `10.6+` (InnoDB, `utf8mb4_unicode_ci`)
- **Process Manager** (on VPS): `pm2` (`npm install -g pm2`)
- **Domain / SSL**: e.g., `https://leave.agri-experience.com`

---

## 2. Create the MySQL Database (Hostinger hPanel)

1. Log in to **Hostinger hPanel** → **Databases** → **Management** (or create via MySQL CLI on VPS).
2. Create a new database:
   - Database name: `agrileave` (or your hPanel prefixed name, e.g. `u123456789_agrileave`)
   - Username: `agrileave_user`
   - Strong password: store it securely.
3. Ensure character set is `utf8mb4` and collation is `utf8mb4_unicode_ci`.
4. Note the host:
   - On the same VPS or hPanel Node.js container: `127.0.0.1` (port `3306`).

---

## 3. Upload / Clone the Application

```bash
git clone <your-repo-url> /var/www/agrileave
cd /var/www/agrileave
git checkout feat/svelte-mysql
npm ci --omit=dev
```

*(If building on the server, run `npm ci` so `vite`, `svelte-check`, and `tailwindcss` devDependencies are available for `npm run build`.)*

---

## 4. Configure `.env`

Copy `.env.example` to `.env` and fill in your production values:

```bash
cp .env.example .env
nano .env
```

Required variables:

```env
# Server
PORT=3000
HOST=0.0.0.0
ORIGIN=https://leave.agri-experience.com
PUBLIC_APP_NAME=AgriLeave

# MySQL Database
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=agrileave
DB_USER=agrileave_user
DB_PASSWORD=your_strong_mysql_password
DB_CONNECTION_LIMIT=10

# Auth & Sessions
# Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
SESSION_SECRET=replace_with_64_char_random_hex
DEFAULT_IMPORTED_USER_PASSWORD=AgriLeave@2026!ChangeMe

# Transactional Email (Hostinger SMTP)
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=noreply@agri-experience.com
SMTP_PASS=your_email_password
SMTP_FROM="AgriLeave System <noreply@agri-experience.com>"

# Gemini AI Leave Assistant
GEMINI_API_KEY=your_gemini_api_key

# Optional: Google Workspace Service Account (Calendar Sync & Gmail Vacation Responder)
GOOGLE_CLIENT_EMAIL=
GOOGLE_PRIVATE_KEY=
GOOGLE_CALENDAR_ID=primary
```

> **Important**: `ORIGIN` must match your exact public HTTPS URL (e.g. `https://leave.agri-experience.com`) so SvelteKit CSRF protection accepts form/API `POST` requests behind Nginx/Apache/Cloudflare.

---

## 5. Run Database Migrations & Import Initial Data

### Step 5a: Create Tables
```bash
npm run db:migrate
```
This executes `migrations/*.sql` in order and creates all tables (`staff`, `sessions`, `leave_applications`, `compensation_claims`, `compensation_awards`, `gazetted_holidays`, `blackout_periods`, `system_config`, `audit_logs`, `annual_reset_logs`).

### Step 5b: Import JSON Data (Optional — Migrating from Google Apps Script)
Place `staff_data.json` and `leave_applications.json` (and optional `holidays.json`, `system_config.json`, `compensation_claims.json`) in the project root (or pass `--dir /path/to/exports`), then run:

```bash
npm run db:import-json
```

All imported staff accounts are assigned `DEFAULT_IMPORTED_USER_PASSWORD` with `must_change_password = 1`, forcing each user to set a new password on their first login.

---

## 6. Build the Application

```bash
npm run check
npm run build
```

This compiles the SvelteKit Node server into the `build/` directory.

---

## 7. Start with PM2 (Hostinger VPS) or Node.js Startup

### Option A: PM2 (Recommended for VPS)
```bash
pm2 start build/index.js --name agrileave --env production
pm2 save
pm2 startup
```

Useful PM2 commands:
- `pm2 logs agrileave` — inspect server logs
- `pm2 restart agrileave` — restart after `.env` or code updates
- `pm2 status` — check process health

### Option B: Direct Node Startup (Hostinger Node.js App Panel)
Set the **Entry Point / Start Command** in Hostinger's Node.js dashboard to:
```bash
npm start
```
(which runs `node build`).

---

## 8. Reverse Proxy (Nginx on VPS)

If using Nginx with Let's Encrypt SSL on your VPS:

```nginx
server {
    listen 80;
    server_name leave.agri-experience.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name leave.agri-experience.com;

    ssl_certificate /etc/letsencrypt/live/leave.agri-experience.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/leave.agri-experience.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 9. Post-Deployment Verification

1. Visit `https://leave.agri-experience.com/login` and sign in with an admin/HR account.
2. Complete the forced password change prompt if `must_change_password` is enabled.
3. Verify:
   - Dashboard balance cards & Kenya Gazetted Holidays load.
   - Submitting a test leave application computes business days and 4-tier deduction waterfall.
   - SMTP test (check logs if SMTP is unconfigured; no-op fallback will log safely).
   - Gemini AI Assistant responds in the floating widget (if `GEMINI_API_KEY` is set).
