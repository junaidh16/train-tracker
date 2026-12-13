import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1]))

from src.api_client import TrainNTESClient
from src.db import get_conn, init_schema

CORRIDORS = {
    "HWH-KMME": [
        ("HWH", "Howrah Jn"),
        ("BDC", "Bandel Jn"),
        ("BWN", "Barddhaman Jn"),
        ("MNAE", "Mankar"),
        ("PAN", "Panagarh"),
        ("DGR", "Durgapur"),
        ("UDL", "Andal Jn"),
        ("RNG", "Raniganj"),
        ("ASN", "Asansol Jn"),
        ("STN", "Sitarampur Jn"),
        ("ULT", "Kulti"),
        ("BRR", "Barakar"),
        ("KMME", "Kumardubi"),
    ],
    "MAS-JTJ": [
        ("MAS", "MGR Chennai Central"),
        ("PER", "Perambur"),
        ("TRL", "Tiruvallur"),
        ("AJJ", "Arakkonam Jn"),
        ("KPD", "Katpadi Jn"),
        ("AB", "Ambur"),
        ("VN", "Vaniyambadi"),
        ("JTJ", "Jolarpettai Jn"),
    ],
}

# Segment pairs catch both full-corridor and partial-overlap trains
DISCOVERY_PAIRS = {
    "HWH-KMME": [
        ("HWH", "KMME"),
        ("HWH", "ASN"),
        ("ASN", "KMME"),
        ("BWN", "ASN"),
        ("KMME", "HWH"),
        ("ASN", "HWH"),
    ],
    "MAS-JTJ": [
        ("MAS", "JTJ"),
        ("MAS", "KPD"),
        ("KPD", "JTJ"),
        ("JTJ", "MAS"),
    ],
}


def main():
    print("1. Creating database schema...")
    init_schema()

    api = TrainNTESClient()
    with get_conn() as conn:
        with conn.cursor() as cur:
            for cid, stations in CORRIDORS.items():
                for seq, (code, name) in enumerate(stations, start=1):
                    cur.execute(
                        """
                        INSERT INTO corridor_stations (corridor_id, seq, station_code, station_name)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (corridor_id, station_code)
                        DO UPDATE SET seq = EXCLUDED.seq, station_name = EXCLUDED.station_name
                        """,
                        (cid, seq, code, name),
                    )

                seen = {}
                for src, dst in DISCOVERY_PAIRS[cid]:
                    try:
                        for t in api.discover_trains_between(src, dst):
                            seen[t["train_no"]] = t["train_name"]
                    except Exception as e:
                        print(f"   Warning: discovery failed for {src}->{dst}: {e}")

                for t_no, t_name in seen.items():
                    cur.execute(
                        """
                        INSERT INTO trains (train_no, train_name, corridor_id)
                        VALUES (%s, %s, %s)
                        ON CONFLICT (train_no)
                        DO UPDATE SET train_name = EXCLUDED.train_name, updated_at = NOW()
                        """,
                        (t_no, t_name, cid),
                    )
                print(f"2. Seeded {cid}: {len(stations)} stations, {len(seen)} trains.")
        conn.commit()
    print("Initialization complete.")


if __name__ == "__main__":
    main()