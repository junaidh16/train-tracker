from datetime import date, datetime, timedelta, timezone
from ntes import NTESClient
import os
import requests

_RELAY_URL = os.getenv("NTES_RELAY_URL")
if _RELAY_URL:
    _orig_request = requests.Session.request

    def _relayed_request(self, method, url, *args, **kwargs):
        if "enquiry.indianrail.gov.in" in str(url):
            headers = dict(kwargs.pop("headers", None) or {})
            headers["x-target-url"] = str(url)
            kwargs["headers"] = headers
            return _orig_request(self, method, _RELAY_URL, *args, **kwargs)
        return _orig_request(self, method, url, *args, **kwargs)

    requests.Session.request = _relayed_request

IST = timezone(timedelta(hours=5, minutes=30))


def parse_ntes_time(time_str: str | None, journey_date: date) -> datetime | None:
    """Parse NTES strings like '19:40 09-Dec' or '23:46' (WTTSTNS) and attach IST."""
    if not time_str or not isinstance(time_str, str):
        return None
    cleaned = time_str.strip()
    if cleaned in ("", "SRC", "DST", "Source", "Destination", "--", "NA"):
        return None
    try:
        dt = datetime.strptime(f"{cleaned} {journey_date.year}", "%H:%M %d-%b %Y")
        if journey_date.month == 12 and dt.month == 1:
            dt = dt.replace(year=journey_date.year + 1)
        elif journey_date.month == 1 and dt.month == 12:
            dt = dt.replace(year=journey_date.year - 1)
        return dt.replace(tzinfo=IST)
    except ValueError:
        try:
            # Handle WTTSTNS format like '23:46' (time only)
            t = datetime.strptime(cleaned, "%H:%M").time()
            return datetime.combine(journey_date, t, tzinfo=IST)
        except ValueError:
            return None


def signed_delay_min(actual_or_est: datetime | None, scheduled: datetime | None) -> int | None:
    """Compute signed delay (ETA - STA) in minutes so early arrivals are negative."""
    if not actual_or_est or not scheduled:
        return None
    return int((actual_or_est - scheduled).total_seconds() // 60)


class TrainNTESClient:
    def __init__(self):
        self.client = NTESClient()

    def discover_trains_between(self, from_code: str, to_code: str) -> list[dict]:
        """Return trains between two stations."""
        res = self.client.trains_between(from_code, to_code) or {}
        trains = res.get("Trains") or res.get("trains") or []
        results = []
        for t in trains:
            t_no = str(t.get("TrainNumber") or t.get("TrainNo") or t.get("trainNo") or "").strip()
            t_name = str(t.get("TrainName") or t.get("trainName") or "").strip()
            if t_no:
                results.append({"train_no": t_no, "train_name": t_name})
        return results

    def discover_trains_at_station(self, station_code: str) -> list[dict]:
        """Return trains currently listed on a station's live board."""
        res = self.client.station_live(station_code) or {}
        trains = res.get("TrainsAtStation") or res.get("trainsAtStation") or []
        results = []
        for t in trains:
            t_no = str(t.get("TrainNumber") or t.get("TrainNo") or t.get("trainNo") or "").strip()
            t_name = str(t.get("TrainName") or t.get("trainName") or "").strip()
            if t_no:
                results.append({"train_no": t_no, "train_name": t_name})
        return results

    def fetch_live_status(
        self, train_no: str, ref_date: date | None = None
    ) -> tuple[date | None, list[dict]]:
        """Try today's start date first; if empty, fall back to yesterday (overnight trains)."""
        base_date = ref_date or datetime.now(IST).date()

        for offset in (0, -1):
            j_date = base_date + timedelta(days=offset)
            date_str = j_date.strftime("%d-%b-%Y")
            try:
                raw = self.client.live_status(train_no, date_str)
            except Exception:
                continue

            if not raw or not isinstance(raw, dict):
                continue

            stns = raw.get("STNS") or raw.get("stns") or []
            if not stns:
                continue

            parsed = []
            for s in stns:
                # 1. Commercial halt station
                parsed.append(self._parse_stop(s, j_date, is_halt=True))
                # 2. Non-stopping pass-through stations (WTTSTNS)
                for w in (s.get("WTTSTNS") or s.get("wttstns") or []):
                    parsed.append(self._parse_stop(w, j_date, is_halt=False))

            return j_date, [p for p in parsed if p["station_code"]]

        return None, []

    def _parse_stop(self, s: dict, j_date: date, is_halt: bool) -> dict:
        code = str(
            s.get("SC") or s.get("STN") or s.get("stnCode") or s.get("StationCode") or ""
        ).strip().upper()
        sta = parse_ntes_time(s.get("STA"), j_date)
        eta = parse_ntes_time(s.get("ETA"), j_date)
        std = parse_ntes_time(s.get("STD"), j_date)
        etd = parse_ntes_time(s.get("ETD"), j_date)

        return {
            "station_code": code,
            "is_halt": is_halt,
            "sta": sta,
            "eta": eta,
            "std": std,
            "etd": etd,
            "arr_delay_min": signed_delay_min(eta, sta),
            "dep_delay_min": signed_delay_min(etd, std),
            "isa": bool(s.get("ISA")),
            "isd": bool(s.get("ISD")),
            "platform": str(s.get("PF") or "").strip() or None,
        }