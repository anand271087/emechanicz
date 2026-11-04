# eMechanicz CRM

Sales portal for Emechanicz Test Solutions. The first module is the **quotation builder**: create a
quotation in the company's standard format, preview it, download it as PDF or Word, and email it to
the customer. Works on desktop and mobile browsers.

```
frontend/  React + Vite + TypeScript + Tailwind   (login via Supabase Auth, calls the API)
backend/   FastAPI (Python)                        (all data access, PDF/Word generation, email)
supabase/  SQL migrations for the Supabase Postgres database
```

The browser only uses Supabase to sign in. Every data request goes to the FastAPI backend with the
user's Supabase token. The backend verifies it against the project's public signing keys and talks
to Postgres with the service-role key. Row Level Security is on with no policies, so the public anon
key cannot read or write any table.

## Prerequisites

- Python 3.12+ and Node 20+
- Pango, for PDF generation: `brew install pango` (macOS) or `apt install libpango-1.0-0 libpangoft2-1.0-0` (Debian/Ubuntu)
- A Supabase project

## First-time setup

1. **Database.** In the Supabase dashboard, open SQL Editor and run each file in
   `supabase/migrations/` in order (`001_…` through `005_…`). It creates the tables and default
   settings (company details, terms, and quote numbering starting after ETS/P301).
2. **Turn off public sign-ups.** Authentication → Sign In / Providers → turn off "Allow new users to
   sign up". Team members are added by an admin under Settings. (The API also rejects any account
   that an admin didn't create, but switch this off so strangers can't create accounts at all.)
3. **Backend**
   ```bash
   cd backend
   cp .env.example .env        # then fill in the values below
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   .venv/bin/python -m scripts.seed_admin   # creates ADMIN_EMAIL / ADMIN_PASSWORD as admin
   ```
4. **Frontend**
   ```bash
   cd frontend
   cp .env.example .env        # then fill in the values below
   npm install
   ```

### backend/.env

| Variable | What it is |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Project Settings → API keys → anon (used only by the admin seed check) |
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API keys → service_role. Secret: never put it in the frontend |
| `CORS_ORIGINS` | Allowed frontend origins, comma-separated, e.g. `https://crm.emechanicz.com`. `*` for local dev |
| `SMTP_HOST`, `SMTP_PORT` | Mail server of the sending mailbox. Port 587 uses STARTTLS; 465 uses SSL |
| `SMTP_USER`, `SMTP_PASSWORD` | Mailbox login. For Google Workspace or Zoho, use an app password |
| `SMTP_FROM` | Address quotations are sent from, e.g. `Sales@emechanicz.com` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin account created by `scripts.seed_admin` |

Common SMTP hosts: Google Workspace `smtp.gmail.com:587`, Zoho `smtp.zoho.in:587`,
Microsoft 365 `smtp.office365.com:587`.

### frontend/.env

| Variable | What it is |
|---|---|
| `VITE_SUPABASE_URL` | Same project URL as the backend |
| `VITE_SUPABASE_ANON_KEY` | The anon (public) key |
| `VITE_API_BASE_URL` | Where the backend runs, e.g. `http://localhost:8000` |

## Running locally

```bash
cd backend && ./run.sh          # API on http://localhost:8000 (docs at /docs)
cd frontend && npm run dev      # app on http://localhost:5173
```

To try it on your phone, run `npm run dev` and open the "Network" URL it prints (same Wi-Fi), and set
`VITE_API_BASE_URL` to your computer's LAN address, e.g. `http://192.168.1.20:8000`.

## Tests

```bash
cd backend && .venv/bin/pytest            # unit + API tests (in-memory DB)
cd backend && .venv/bin/pytest -m integration   # checks the live Supabase schema
cd frontend && npm test && npm run build
```

## How the quotation document is made

`backend/app/templates/quote.html` is the single source of the quotation layout. The PDF is rendered
from it by WeasyPrint, and the in-app preview shows the same HTML, so what you see is what the
customer gets. The Word file (`backend/app/services/docx_gen.py`) follows the same layout. The
font is Carlito, a free font with the same measurements as Calibri, bundled in `backend/app/static/fonts`.
Company details, default terms, and numbering are edited in the app under Settings (admin only).

Line items support two special cases from existing quotations:
- **Description-only rows**: leave qty and price blank (e.g. "Documentation & Training").
- **Shared price**: tick "Share one price with the row above" to merge rows under one qty/price cell.

Item descriptions are remembered: the Description box suggests up to 5 saved descriptions (most
recently used first; typing filters them, ignoring upper/lower case, with those that start with your
text listed first). New descriptions are added when a quotation is saved, downloaded or emailed.
Descriptions are saved with a capital first letter, on the quotation and in the list.
The Items page can add items one at a time or upload an Excel list (`frontend/public/items-template.xlsx`);
uploads only append, skipping items already in the list (any upper/lower case), repeats and blank rows.
Typos can be fixed or removed there too.

## Quotation formats and currency

Each quotation is **Standard** (the one-page layout) or **Detailed** (a 3-page proposal: cover, introduction,
overview, price table, deliverables, payment terms with order address, contacts, bank details and closing),
and is priced in **INR** or **USD**. New quotations start as Standard in INR. Detailed text defaults live in
Settings → Defaults for Detailed quotations; `{customer}`, `{project}` and `{currency}` are filled in when the
document is made. Dashboard totals never mix currencies: USD totals are shown beside the rupee figures.

## Bill of Materials (BOM)

Every quotation can have an optional BOM (ETS part number, description, material part no, quantity, unit
price, total, category; prices always in INR). Rows with an ETS part number are remembered in a parts list
and suggested as you type. A BOM can be uploaded from Excel (`frontend/public/bom-template.xlsx`). The builder
and quote page show the BOM total and, for rupee quotations, the margin; the margin is never printed. Tick
"Include the BOM in the quotation document" to print it as an annexure page. Price lines can also carry an
ETS part no, material part no and category, printed as extra columns only when filled in.

## Uploading existing quotations

Quotations → Upload quotations reads old quotations from PDF, Excel (.xlsx, .xls) or Word (.docx, .doc)
and shows what was read for review before anything is saved. Files whose ref no is already in the system
are skipped; customers are matched ignoring case and punctuation, otherwise added. Saved quotations belong
to the import owner (the `import_owner` app setting, Ramya) unless an admin picks someone else, and count on
the dashboard on the date printed on them. Old .doc files need `antiword` (installed in the Docker image).

## Dashboard (admins only)

Shows who created how many quotations and their value for Today, Last 30 days, This quarter and
This year. Quarters and years follow the Indian financial year (Apr–Mar), and days are counted in
India time. It also lists top customers, the latest 10 quotations and, for the year, quotations per
month. Team member names come from Settings → Team members; anyone without a name shows as their email.

## Adding a new CRM module

The code is organised so each module is self-contained:

1. **Database**: add `supabase/migrations/00N_<module>.sql` (enable RLS, no policies).
2. **Backend**: `app/schemas/<module>.py` (request models), `app/services/<module>.py` (logic and data
   access), `app/routers/<module>.py` (HTTP routes under `/api/v1/<module>`, with
   `Depends(get_current_user)`), then `app.include_router(...)` in `app/main.py`. Add tests in
   `backend/tests/` using `tests/fakes.py`.
3. **Frontend**: pages in `src/modules/<module>/`, one entry in `src/modules/registry.tsx` (sidebar and
   mobile tabs), and a route in `src/App.tsx`.

## Deploying

The backend runs from `backend/Dockerfile`, which installs Pango for PDFs, on Render. The frontend
is a static site on Vercel or Netlify. Deploy in this order, because each side needs the other's URL.

1. **Backend on Render**: New → Blueprint → pick this repo. Render reads `render.yaml` and asks for
   the secret values: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` and the `SMTP_*` settings
   from `backend/.env`. Set `CORS_ORIGINS` to `*` for now. When it's live, open
   `https://<service>.onrender.com/api/v1/health`, which should show `{"status":"ok"}`.
2. **Frontend on Vercel**: Add New → Project → import this repo, set Root Directory to `frontend`,
   and add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_BASE_URL` (the Render URL,
   no trailing slash). `frontend/vercel.json` handles page refreshes on deep links.
   **Or on Netlify**: import the repo. `netlify.toml` sets the base directory and build, and
   `frontend/public/_redirects` handles deep links. Add the same three `VITE_*` variables.
3. **Lock CORS**: in Render, set `CORS_ORIGINS` to the frontend URL (e.g.
   `https://emechanicz.vercel.app`) and save. Render redeploys automatically.

Render's free plan sleeps after about 15 minutes idle, so the first request after that takes
30–60 seconds. Upgrade the service to a paid plan to keep it always on.
