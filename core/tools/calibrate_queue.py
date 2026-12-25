"""Calibrate every point that has no calibration yet: in one region, or in every region of a state.

One point at a time, each through calibrate.py, so every Open-Meteo request is paced under the free limits
(calib_fetch.py's ledger, shared with any other calibration on this machine). Resumable: a point whose
data/<id>_calibration.json exists is skipped, and what an interrupted point downloaded is in the cache, so
stopping and starting again loses little. Only one queue runs at a time; a second one says so and exits.
A point that fails is logged and the queue goes on; run it again to retry.

Progress goes to .build/cache/calibration/queue-<site>.log (and the screen, unless --background).

Run: yarn tool <state>/<region> calibrate_queue.py [--background]
     yarn tool <state> calibrate_queue.py [--background]       every region of the state
     --background   start detached and return at once (the log says how it goes)
     --list         only list the points still to calibrate
"""
import datetime as dt, fcntl, json, os, signal, subprocess, sys, time
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from atlas_site import CACHE, SITE  # noqa: E402

DIR = CACHE / 'calibration'
DIR.mkdir(parents=True, exist_ok=True)
REPO = Path(SITE['paths']['repo'])
LOG = DIR / f"queue-{SITE['id'].replace('/', '-')}.log"


def regions():
    """(site id, data folder) of each region this queue covers."""
    if SITE['kind'] == 'region':
        return [(SITE['id'], Path(SITE['paths']['public']) / 'data')]
    if SITE['kind'] == 'landing':
        return [(f"{SITE['atlas']['id']}/{r['id']}", Path(SITE['paths']['regionsDir']) / r['id'] / 'public' / 'data')
                for r in SITE['regions']]
    raise SystemExit('calibrate_queue.py runs for a region (utah/central) or a state (utah)')


def pending():
    out = []
    for site, data in regions():
        for r in json.loads((data / 'resorts.json').read_text())['resorts']:
            if not (data / f"{r['id']}_calibration.json").exists():
                out.append((site, data, r['id'], r['snotel']['triplet']))
    # points sharing a SNOTEL station side by side: the second reuses the first's temperature computation
    first = {}
    for i, p in enumerate(out):
        first.setdefault(p[3], i)
    return sorted(out, key=lambda p: (first[p[3]], out.index(p)))


def log(msg):
    line = f"{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}  {msg}"
    with open(LOG, 'a') as fh:
        fh.write(line + '\n')
    if not os.environ.get('CAL_QUEUE_DETACHED'):   # detached, the screen is the log already
        print(line, flush=True)


def main():
    args = sys.argv[1:]
    todo = pending()
    if '--list' in args:
        for site, _, pid, st in todo:
            print(f'{site} {pid} (SNOTEL {st})')
        print(f'{len(todo)} point(s) to calibrate')
        return
    if '--background' in args:
        env = {**os.environ, 'CAL_QUEUE_DETACHED': '1'}
        with open(LOG, 'a') as out:
            p = subprocess.Popen([sys.executable, '-I', os.path.abspath(__file__)], stdout=out, stderr=subprocess.STDOUT,
                                 stdin=subprocess.DEVNULL, env=env, cwd=REPO, start_new_session=True)
        print(f'calibration queue started in the background (pid {p.pid}, {len(todo)} point(s)); progress: {LOG}')
        return

    lock = open(DIR / 'queue.lock', 'a+')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        lock.seek(0)
        print(f'another calibration queue is running ({lock.read().strip() or "pid unknown"}); it covers its own '
              f'points, then this one can run (or run it again later: it resumes)')
        return
    lock.seek(0); lock.truncate(); lock.write(f"pid {os.getpid()}, {SITE['id']}"); lock.flush()

    child = None

    def stop(sig, _frame):
        if child and child.poll() is None:
            child.terminate()
        log(f'stopped (signal {sig}); run again to resume')
        sys.exit(1)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    log(f"queue for {SITE['id']}: {len(todo)} point(s) to calibrate")
    failed = []
    tsx = REPO / 'node_modules' / '.bin' / 'tsx'
    for n, (site, data, pid, station) in enumerate(todo, 1):
        if (data / f'{pid}_calibration.json').exists():
            log(f'[{n}/{len(todo)}] {site} {pid}: already done')
            continue
        log(f'[{n}/{len(todo)}] {site} {pid} (SNOTEL {station}): calibrating')
        t = time.time()
        with open(LOG, 'a') as out:
            child = subprocess.Popen([str(tsx), str(REPO / 'core' / 'infra' / 'cli.ts'), 'tool', site, 'calibrate.py', pid],
                                     stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, cwd=REPO,
                                     env={k: v for k, v in os.environ.items() if k != 'ATLAS_SITE'})
            code = child.wait()
        child = None
        if code == 0 and (data / f'{pid}_calibration.json').exists():
            log(f'[{n}/{len(todo)}] {site} {pid}: done in {(time.time() - t) / 60:.1f} min')
        else:
            failed.append(f'{site} {pid}')
            log(f'[{n}/{len(todo)}] {site} {pid}: FAILED (exit {code}); the queue goes on, run it again to retry')
    log(f"queue for {SITE['id']} finished: {len(todo) - len(failed)} done" + (f", failed: {', '.join(failed)}" if failed else ''))
    if failed:
        sys.exit(1)


main()
