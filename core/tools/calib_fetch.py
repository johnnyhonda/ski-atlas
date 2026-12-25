"""Downloads for calibrate.py: a permanent on-disk cache and Open-Meteo pacing.

- Open-Meteo archive replies (Previous Runs, historical forecasts) for spans that ended at least
  ARCHIVED_AFTER_DAYS ago never change, so they're kept for good in .build/cache/calibration/open-meteo/,
  one file per request (sha1 of its URL). Re-runs, and points that ask the same thing, don't fetch again.
- SNOTEL replies are kept for SNOTEL_TTL_H hours (.build/cache/calibration/snotel/): NRCS revises its data
  now and then, so they aren't kept for good, but points sharing a station in one sitting ask once.
- Every Open-Meteo request this machine makes for calibration goes through one ledger
  (.build/cache/calibration/open-meteo-ledger.json, under a file lock), so any number of calibrations at once
  stay under LIMITS, below Open-Meteo's free tier (about 600 calls/min, 5,000/hour, 10,000/day per IP).
  A request counts as Open-Meteo counts it: one call per 10 variables (each model's copy of a variable
  counting as one) and per 14 days, never less than one.
- derived(): a computed result kept beside the downloads, keyed by what it was computed from, so points
  sharing those inputs share the computation.

CAL_CACHE=<dir> (trial fits) keeps every reply there for good instead, as before.
"""
import datetime as dt, fcntl, hashlib, json, os, pathlib, sys, time, urllib.error, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from atlas_site import CACHE, UA  # noqa: E402

DIR = CACHE / 'calibration'
LEDGER = DIR / 'open-meteo-ledger.json'
LIMITS = ((60, 500), (3600, 4000), (86400, 8000))   # (seconds, weighted calls): under 600/min, 5,000/h, 10,000/day
ARCHIVED_AFTER_DAYS = 3
SNOTEL_TTL_H = 24
DERIVED_VERSION = 1      # bump when a derived computation changes, so old results aren't reused


class Stats:
    def __init__(self):
        self.requests = self.weighted = self.hits = self.hit_weighted = self.snotel = self.snotel_hits = self.derived_hits = 0

    def summary(self):
        return (f'Open-Meteo: {self.requests} requests ({self.weighted:.1f} weighted calls) fetched, '
                f'{self.hits} ({self.hit_weighted:.1f}) from the cache · SNOTEL: {self.snotel} fetched, '
                f'{self.snotel_hits} from the cache · shared computations reused: {self.derived_hits}')


STATS = Stats()


def weight(url):
    """Open-Meteo's count for one request: variables × models per 10, times days per 14, at least 1 each."""
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    nvars = sum(len(v.split(',')) for k in ('hourly', 'daily') for v in q.get(k, []))
    nmodels = len(q['models'][0].split(',')) if 'models' in q else 1
    days = 1
    if 'start_date' in q and 'end_date' in q:
        days = (dt.date.fromisoformat(q['end_date'][0]) - dt.date.fromisoformat(q['start_date'][0])).days + 1
    return max(1.0, nvars * nmodels / 10) * max(1.0, days / 14)


def _archived(url):
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    end = q.get('end_date', [None])[0]
    return bool(end) and dt.date.fromisoformat(end) <= dt.date.today() - dt.timedelta(days=ARCHIVED_AFTER_DAYS)


def _key(text):
    return hashlib.sha1(text.encode()).hexdigest()


def _write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f'.{os.getpid()}.tmp')
    tmp.write_text(json.dumps(obj))
    os.replace(tmp, path)


def pace(w, log=print):
    """Wait until w more weighted calls keep this machine under LIMITS, then record them."""
    DIR.mkdir(parents=True, exist_ok=True)
    said = False
    while True:
        with open(DIR / 'open-meteo-ledger.lock', 'w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            now = time.time()
            try:
                ledger = [e for e in json.loads(LEDGER.read_text()) if e[0] > now - 86400]
            except (FileNotFoundError, ValueError):
                ledger = []
            wait = 0.0
            for span, cap in LIMITS:
                recent = [e for e in ledger if e[0] > now - span]
                used = sum(x for _, x in recent)
                if used + w > cap:
                    # the earliest moment enough of this window's calls have aged out
                    need, t = used + w - cap, None
                    for at, x in sorted(recent):
                        need -= x
                        if need <= 0:
                            t = at + span - now
                            break
                    wait = max(wait, t if t is not None else span)
            if wait <= 0:
                ledger.append([now, round(w, 3)])
                _write(LEDGER, ledger)
                return
        if not said:
            log(f'pacing: waiting {wait / 60:.1f} min to stay under Open-Meteo\'s free limits')
            said = True
        time.sleep(min(max(wait, 1), 60))


def _fetch(url, om, tries=5, log=print):
    k = limited = 0
    while True:
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if om and e.code == 429 and limited < 12:
                # Open-Meteo says a limit is reached (another program on this IP, say): wait it out
                reason = ''
                try:
                    reason = json.loads(e.read()).get('reason', '')
                except Exception:
                    pass
                pause = 65 if 'inute' in reason else 600 if 'ourly' in reason else 1800
                log(f'Open-Meteo limit reached ({reason or "429"}): waiting {pause // 60} min')
                limited += 1
                time.sleep(pause)
                continue
            k += 1
            if k >= tries:
                raise
        except Exception:
            k += 1
            if k >= tries:
                raise
        time.sleep(5 * k)


def get(url, tries=5, log=print):
    """A source's JSON reply, from the cache when it can be."""
    trial = os.environ.get('CAL_CACHE')
    om = urllib.parse.urlparse(url).netloc.endswith('open-meteo.com')
    w = weight(url) if om else 0
    if trial:
        path, fresh = pathlib.Path(trial) / (_key(url) + '.json'), lambda p: True
    elif om:
        path = DIR / 'open-meteo' / (_key(url) + '.json') if _archived(url) else None
        fresh = lambda p: True
    else:
        path = DIR / 'snotel' / (_key(url) + '.json')
        fresh = lambda p: time.time() - p.stat().st_mtime < SNOTEL_TTL_H * 3600
    if path and path.exists() and fresh(path):
        try:
            j = json.loads(path.read_text())
            if om:
                STATS.hits += 1; STATS.hit_weighted += w
            else:
                STATS.snotel_hits += 1
            return j
        except ValueError:
            pass   # a torn file: fetch again
    if om:
        pace(w, log)
    j = _fetch(url, om, tries, log)
    if om:
        STATS.requests += 1; STATS.weighted += w
    else:
        STATS.snotel += 1
    if path:
        _write(path, j)
    return j


def derived(name, inputs, compute):
    """compute(), or its result from an earlier run with the same inputs (a JSON-able description)."""
    if os.environ.get('CAL_CACHE'):
        return compute()
    path = DIR / 'derived' / f'{name}-{_key(json.dumps([DERIVED_VERSION, inputs], sort_keys=True))}.json'
    if path.exists():
        try:
            STATS.derived_hits += 1
            return json.loads(path.read_text())['result']
        except ValueError:
            STATS.derived_hits -= 1
    result = compute()
    _write(path, {'inputs': inputs, 'result': result})
    return json.loads(json.dumps(result))
