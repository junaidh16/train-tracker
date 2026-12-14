import os
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

load_dotenv()


def get_conn():
    return psycopg2.connect(
        os.environ["DATABASE_URL"],
        keepalives=1,
        keepalives_idle=30,
        keepalives_interval=10,
        keepalives_count=5,
    )


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS corridor_stations (
    corridor_id   TEXT NOT NULL,
    seq           INT NOT NULL,
    station_code  TEXT NOT NULL,
    station_name  TEXT,
    PRIMARY KEY (corridor_id, station_code)
);

CREATE TABLE IF NOT EXISTS trains (
    train_no      TEXT PRIMARY KEY,
    train_name    TEXT,
    corridor_id   TEXT,
    active        BOOLEAN DEFAULT TRUE,
    updated_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS train_schedule (
    train_no      TEXT NOT NULL REFERENCES trains(train_no) ON DELETE CASCADE,
    seq           INT NOT NULL,
    station_code  TEXT NOT NULL,
    is_halt       BOOLEAN DEFAULT TRUE,
    PRIMARY KEY (train_no, station_code)
);

CREATE TABLE IF NOT EXISTS train_status_log (
    id            BIGSERIAL PRIMARY KEY,
    polled_at     TIMESTAMPTZ DEFAULT NOW(),
    train_no      TEXT NOT NULL,
    journey_date  DATE NOT NULL,
    station_code  TEXT NOT NULL,
    is_halt       BOOLEAN DEFAULT TRUE,
    sta           TIMESTAMPTZ,
    eta           TIMESTAMPTZ,
    std           TIMESTAMPTZ,
    etd           TIMESTAMPTZ,
    arr_delay_min INT,
    dep_delay_min INT,
    isa           BOOLEAN DEFAULT FALSE,
    isd           BOOLEAN DEFAULT FALSE,
    platform      TEXT
);

CREATE INDEX IF NOT EXISTS idx_status_log_train_date
    ON train_status_log (train_no, journey_date, polled_at DESC);

CREATE TABLE IF NOT EXISTS train_run_stops (
    train_no      TEXT NOT NULL,
    journey_date  DATE NOT NULL,
    station_code  TEXT NOT NULL,
    is_halt       BOOLEAN DEFAULT TRUE,
    sta           TIMESTAMPTZ,
    ata           TIMESTAMPTZ,
    std           TIMESTAMPTZ,
    atd           TIMESTAMPTZ,
    arr_delay_min INT,
    dep_delay_min INT,
    updated_at    TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (train_no, journey_date, station_code)
);
"""


def init_schema():
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
        conn.commit()