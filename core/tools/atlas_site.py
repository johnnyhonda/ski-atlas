"""The site a tool runs for (yarn tool <site> <script>, which sets ATLAS_SITE to .build/<site>/site.json):
its config and the folders its files live in."""
import json, os
from pathlib import Path

if not os.environ.get('ATLAS_SITE'):
    raise SystemExit('run through yarn: yarn tool <site> <script> [args], e.g. yarn tool colorado/north terrain.py')
SITE = json.loads(Path(os.environ['ATLAS_SITE']).read_text())
ATLAS, REGION = SITE['atlas'], SITE['region']
PUBLIC = Path(SITE['paths']['public'])        # served files: data/, img/, tiles/, logos/
TOOLS = Path(SITE['paths']['tools'])          # unserved inputs: tours.json, home_topo.json
ATLAS_DATA = Path(SITE['paths']['atlasData'])
CACHE = Path(SITE['paths']['cache'])          # downloads shared by every site
CACHE.mkdir(parents=True, exist_ok=True)
UA = {'User-Agent': SITE['userAgent']}
