# Train Tracker — Pan-India-ready Pilot (HWH–ASN–Sitarampur–Chittaranjan corridor)

A system that predicts which train will *actually* arrive first at a station,
by learning from each train's historical running patterns and detecting
overtaking behaviour between trains sharing the same track — not just
showing a single train's raw delay number.

## Project structure

```
train-tracker/
├── .env.example          # copy to .env and fill in your real secrets
├── requirements.txt       # Python dependencies
├── README.md              # this file
├── src/
│   ├── __init__.py
│   ├── config.py          # loads settings from .env
│   ├── db.py               # Azure PostgreSQL connection + schema + queries
│   ├── api_client.py       # calls the live train-status API
│   └── poller.py           # the background polling loop (the core logic)
├── scripts/
│   ├── init_db.py          # run once to create tables in Azure
│   ├── run_poller.py       # the actual entrypoint you run to start logging
│   └── check_data.py       # quick CLI to inspect what's been collected
└── data/
    └── trains.py           # your tracked train list (route config)
```

## Setup

### 1. Create the Azure PostgreSQL database
1. Go to the Azure Portal → "Create a resource" → search **Azure Database for PostgreSQL**
2. Choose **Flexible Server** (not single server — that's being retired)
3. Pick the **Burstable B1ms** tier (cheapest; free for the first 12 months on a new Azure account / student Azure credits)
4. Set a server name, admin username, and a strong password — you'll need these next
5. Under **Networking**, allow your current IP address (and "Allow public access from Azure services" if you'll deploy this later) so you can connect from your laptop
6. Once created, go to the server's **Overview** page and copy the **server name** (looks like `yourserver.postgres.database.azure.com`)
7. In **Databases**, create a new database inside the server, e.g. `traintracker`

### 2. Configure your local project
```bash
cp .env.example .env
```
Open `.env` and fill in:
- `DB_HOST` — your Azure server name
- `DB_NAME` — the database you created (e.g. `traintracker`)
- `DB_USER` — the admin username
- `DB_PASSWORD` — the password you set
- `RAILWAY_API_KEY` — free key from https://railwayapi.com

### 3. Install dependencies
```bash
pip install -r requirements.txt --break-system-packages
```

### 4. Initialize the database schema
```bash
python scripts/init_db.py
```
This connects to your Azure database and creates the tables.

### 5. Start the poller
```bash
python scripts/run_poller.py
```
Leave this running (ideally in a `tmux`/`screen` session, or later as a proper
scheduled cloud job) — it logs a snapshot of every tracked train on a timer,
building your historical dataset day by day.

### 6. Check progress anytime
```bash
python scripts/check_data.py
```

## Why this structure

- **Secrets never live in code** — `.env` is gitignored; `.env.example` shows
  what's needed without exposing real credentials. Important if you push this
  to GitHub for your capstone submission.
- **`db.py` is the only file that talks to the database** — if you ever switch
  from PostgreSQL to something else, only this file changes.
- **`data/trains.py` is your editable route config** — add more trains/routes
  here as you expand toward more corridors later, without touching the
  polling logic itself.
- **`scripts/` are the things you actually run**; `src/` is the logic they
  import. This separation is standard practice and will look correct to
  evaluators reviewing your code.
