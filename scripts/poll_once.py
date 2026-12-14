import sys
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.path.append(str(Path(__file__).resolve().parents[1]))

from src.api_client import TrainNTESClient
from src.db import get_conn


def main():
    api = TrainNTESClient()

    # 1. Read corridor stations (short-lived DB connection)
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT station_code FROM corridor_stations")
            corridor_codes = {row[0] for row in cur.fetchall()}

    # 2. Auto-discover trains from live station boards (NO DB connection open)
    discovered = []
    for code in corridor_codes:
        try:
            discovered.extend(api.discover_trains_at_station(code))
        except Exception:
            continue

    # 3. Save newly discovered trains & load full train list (short-lived DB connection)
    with get_conn() as conn:
        with conn.cursor() as cur:
            new_count = 0
            for t in discovered:
                cur.execute(
                    """
                    INSERT INTO trains (train_no, train_name)
                    VALUES (%s, %s)
                    ON CONFLICT (train_no) DO NOTHING
                    """,
                    (t["train_no"], t["train_name"]),
                )
                new_count += cur.rowcount
            conn.commit()

            cur.execute("SELECT train_no FROM trains")
            trains = [row[0] for row in cur.fetchall()]

    print(
        f"Auto-discovered {new_count} new trains. "
        f"Polling {len(trains)} trains across {len(corridor_codes)} corridor stations...",
        flush=True,
    )

    # 4. Fetch all live statuses in parallel (NO DB connection open)
    def _fetch(train_no: str):
        return train_no, api.fetch_live_status(train_no)

    results = []
    processed = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(_fetch, t_no) for t_no in trains]
        for fut in as_completed(futures):
            processed += 1
            try:
                t_no, (j_date, stops) = fut.result()
                if j_date and stops:
                    corridor_stops = [
                        s for s in stops if s["station_code"] in corridor_codes
                    ]
                    if corridor_stops:
                        results.append((t_no, j_date, corridor_stops))
            except Exception:
                pass

            if processed % 100 == 0 or processed == len(trains):
                print(
                    f"Fetched {processed}/{len(trains)} trains "
                    f"({len(results)} active in corridors)",
                    flush=True,
                )

    # 5. Write everything to Neon in one fast, fresh connection
    logged_rows = 0
    history_rows = 0
    with get_conn() as conn:
        with conn.cursor() as cur:
            for t_no, j_date, corridor_stops in results:
                for idx, s in enumerate(corridor_stops, start=1):
                    cur.execute(
                        """
                        INSERT INTO train_schedule (train_no, seq, station_code, is_halt)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (train_no, station_code) DO NOTHING
                        """,
                        (t_no, idx, s["station_code"], s["is_halt"]),
                    )
                    cur.execute(
                        """
                        INSERT INTO train_status_log (
                            train_no, journey_date, station_code, is_halt,
                            sta, eta, std, etd, arr_delay_min, dep_delay_min,
                            isa, isd, platform
                        ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        """,
                        (
                            t_no, j_date, s["station_code"], s["is_halt"],
                            s["sta"], s["eta"], s["std"], s["etd"],
                            s["arr_delay_min"], s["dep_delay_min"],
                            s["isa"], s["isd"], s["platform"],
                        ),
                    )
                    logged_rows += 1

                    if s["isa"] or s["isd"]:
                        cur.execute(
                            """
                            INSERT INTO train_run_stops (
                                train_no, journey_date, station_code, is_halt,
                                sta, ata, std, atd, arr_delay_min, dep_delay_min
                            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            ON CONFLICT (train_no, journey_date, station_code)
                            DO UPDATE SET
                                ata = COALESCE(EXCLUDED.ata, train_run_stops.ata),
                                atd = COALESCE(EXCLUDED.atd, train_run_stops.atd),
                                arr_delay_min = COALESCE(EXCLUDED.arr_delay_min, train_run_stops.arr_delay_min),
                                dep_delay_min = COALESCE(EXCLUDED.dep_delay_min, train_run_stops.dep_delay_min),
                                updated_at = NOW()
                            """,
                            (
                                t_no, j_date, s["station_code"], s["is_halt"],
                                s["sta"], s["eta"] if s["isa"] else None,
                                s["std"], s["etd"] if s["isd"] else None,
                                s["arr_delay_min"] if s["isa"] else None,
                                s["dep_delay_min"] if s["isd"] else None,
                            ),
                        )
                        history_rows += 1
            conn.commit()

    print(
        f"Poll complete. Inserted {logged_rows} live snapshot rows "
        f"and updated {history_rows} actual history stops."
    )


if __name__ == "__main__":
    main()