// Northwest: the Flathead Avalanche Center's country and the Idaho Panhandle Avalanche Center's Montana zones.
// Whitefish Mountain Resort in the Whitefish Range, Blacktail Mountain above Flathead Lake, Turner Mountain above
// Libby (IPAC's Purcell Mountains zone), Teton Pass Ski Area on the Rocky Mountain Front west of Choteau (no
// avalanche center covers it), and the Marias Pass backcountry (FAC's Flathead Range & Glacier NP zone).
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "northwest",
  name: "Northwest Montana Ski Atlas",
  label: "Northwest",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Whitefish, Blacktail, Turner, Teton Pass Ski Area and the Marias Pass backcountry.",
  // short, unique across the whole domain, and never changed once published (browser storage uses it)
  cachePrefix: "nmo",
  home: {
    resorts: "Whitefish · Blacktail · Turner · Teton Pass Ski Area · Marias Pass",
    backcountry: "Marias Pass",
  },
  landing: {
    // Montana north of 47.6 N and west of 108.5 W (the plains east of it are off the map): the Purcells and
    // Cabinets, the Whitefish and Swan Ranges, Glacier and the Rocky Mountain Front
    bounds: [-116.05, 47.6, -108.5, 49.0],
    resorts: "Whitefish · Blacktail · Turner · Teton Pass Ski Area",
    backcountry: "Marias Pass",
  },
  forecast: {
    // Blacktail rather than Whitefish: its SNOTEL is 4.4 km away and a wind station 4.4 km, while Whitefish's
    // nearest SNOTEL is 30.8 km off; Teton Pass Ski Area has a SNOTEL 1.8 km away but its nearest wind station
    // is a foothills RAWS 12.4 km out on the plains' edge
    primary: "blacktail",
    point: { name: "Blacktail Mountain", lat: 48.0205, lon: -114.375, elevM: 1845, ft: 6053 },
    station: { name: "Blacktail Mtn SNOTEL", triplet: "1144:MT:SNTL", lat: 47.98317, lon: -114.35443, elevM: 1725, ft: 5660 },
    // Wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov (stations?state=MT,
    // read 2026-12-25) and answered with wind readings that day. TT726 (the Blacktail RAWS, 5,675 ft, beside the
    // SNOTEL, 4.4 km from the point) is the primary resort's, used for its wind correction; BIGMS (Big Mountain
    // summit, 6,737 ft, 1.1 km) Whitefish's; SH7MT (USGS/BNSF Shed 7, 6,300 ft, on the slide paths above US-2,
    // 11.8 km west) Marias Pass's, rather than the BNSF station on the pass (MRPMT, 5,230 ft); GSNM8 (Gleason
    // RAWS, 5,060 ft, 12.4 km) Teton Pass Ski Area's: not a ridgetop, a foothills station below the ski area's
    // base, but the only one near it with wind (Mount Lockhart and Waldron, the SNOTELs beside it, report
    // none). None near Turner: the only one with wind, BC Baldy RAWS (BIFM8, 4,190 ft, 4.9 km), sits near the
    // valley floor and reads mostly calm, so it's left out and Turner shows no wind (core/server: a station
    // over 50 km away isn't used).
    windStations: [
      { id: "TT726", name: "Blacktail RAWS (TT726), 5,675 ft", feed: "nws", lat: 47.9827, lon: -114.3562 },
      { id: "BIGMS", name: "Big Mountain summit, Whitefish (BIGMS), 6,737 ft", feed: "nws", lat: 48.502483, lon: -114.342139 },
      { id: "SH7MT", name: "USGS/BNSF Shed 7, US-2 (SH7MT), 6,300 ft", feed: "nws", lat: 48.25689, lon: -113.48589 },
      { id: "GSNM8", name: "Gleason RAWS (GSNM8), 5,060 ft", feed: "nws", lat: 47.8725, lon: -112.67083 },
    ],
  },
  avalancheCenters: ["FAC", "IPAC"],
  map: {
    // from Turner Mountain east past Whitefish, Blacktail and Marias Pass to Teton Pass Ski Area on the Front
    photoBounds: [-115.75, 47.88, -112.7, 48.68],
    // the pass's forecast point (data/resorts.json)
    areas: [
      { name: "Marias Pass", center: [-113.354, 48.3172] },
    ],
  },
  bands: {
    // Treeline from USFS/NLCD Tree Canopy Cover 2025 over USGS 3DEP (the Marias Pass terrain box, 250 ft bins,
    // read 2026-12-25): mean canopy holds near 44–56% to 5,750 ft, then thins steadily to under 10% (AutoATES
    // "open") by 7,250 ft.
    ft: [5750, 7250],
  },
  terrain: {
    // a box round the pass: the Continental Divide either side of it, Glacier's southern peaks north of US-2
    // and the Flathead Range's north end south of it
    boxes: {
      "Marias Pass": [-113.45, 48.26, -113.27, 48.37],
    },
    areas: { "Marias Pass": "Marias Pass" },
  },
});
