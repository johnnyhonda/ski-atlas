// West Central: the West Central Montana Avalanche Center's country and its neighbours. Montana Snowbowl above
// Missoula (WCMAC's Rattlesnake zone), Lost Trail Powder Mountain on US-93 (Bitterroot zone), Lookout Pass on I-90
// (IPAC's Silver Valley & Bitterroot Mountains zone), Discovery above Philipsburg and Great Divide above Helena (no
// avalanche center), and the Lolo Pass backcountry (WCMAC's Bitterroot zone). Maverick Mountain, approved for this
// region, is closed for 2026-27 after the Sand Creek Fire (data/resorts.json sources.not_added), so it's left out.
import { defineRegion } from "../../../../core/config.ts";

export default defineRegion({
  id: "west-central",
  name: "West Central Montana Ski Atlas",
  label: "West Central",
  description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Montana Snowbowl, Discovery, Lost Trail, Lookout Pass, Great Divide and the Lolo Pass backcountry.",
  // short, unique across the whole domain, and never changed once published (browser storage uses it)
  cachePrefix: "wmo",
  home: {
    resorts: "Montana Snowbowl · Discovery · Lost Trail · Lookout Pass · Great Divide · Lolo Pass",
    backcountry: "Lolo Pass",
  },
  landing: {
    // Montana west of 112 W and south of 47.6 N: the Bitterroots, the Rattlesnake, the Sapphires, the Flint Creek and
    // Anaconda Ranges and the Divide above Helena, beside the Northwest and Southwest regions
    bounds: [-116.05, 44.36, -112.0, 47.6],
    resorts: "Montana Snowbowl · Discovery · Lost Trail · Lookout Pass · Great Divide",
    backcountry: "Lolo Pass",
  },
  forecast: {
    // Lost Trail rather than Montana Snowbowl: its SNOTEL is 0.9 km away and a wind-reporting station 0.9 km, while
    // Snowbowl's SNOTEL is 6.6 km away and its nearest working wind station 21.5 km
    primary: "lost-trail",
    point: { name: "Lost Trail", lat: 45.697, lon: -113.9582, elevM: 2215, ft: 7266 },
    // NRCS AWDB station list (stationTriplets=*:MT:SNTL,*:ID:SNTL, activeOnly, read 2026-12-25): 7,890 ft
    station: { name: "Saddle Mtn. SNOTEL", triplet: "727:MT:SNTL", lat: 45.69259, lon: -113.96828, elevM: 2405, ft: 7890 },
    // Ridgetop wind, saved nightly (NWS keeps about a week); every one is listed by api.weather.gov
    // (stations?state=MT and ID, read 2026-12-25) and answered with wind readings that day. None of these points has
    // a true ridgetop anemometer that works, so most are road stations, the only ones with wind there. ITD87 (ITD's
    // Lost Trail Pass station, 7,090 ft, 0.9 km) is the primary resort's, used for its wind correction; PSTM8 (Pistol
    // Creek, 6,043 ft, 21.5 km north-northwest) the nearest working one to Montana Snowbowl (Point Six, PNTM8, 2.5 km
    // away at 7,897 ft, reported only 0 mph for its last 93 readings since 2026-12-21, likely an iced sensor, so
    // it's left out: the nearest listed station would win); MTGTL (MDT's Georgetown Lake station, 6,338 ft, 9.6 km)
    // to Discovery; MTLPS (MDT's I-90 Lookout Pass station, 4,724 ft, 1.5 km) to Lookout Pass; MTMDP (MDT's US-12
    // MacDonald Pass station, 6,325 ft, 21.2 km south) to Great Divide; ITD28 (ITD's Lolo Pass station, 5,262 ft,
    // 0.1 km) to Lolo Pass (the SNOTEL there reports no wind). Each point's nearest is within 50 km
    // (core/server WIND_MAX_KM).
    windStations: [
      { id: "ITD87", name: "Lost Trail Pass, US-93 (ITD87), 7,090 ft", feed: "nws", lat: 45.69302, lon: -113.94835 },
      { id: "PSTM8", name: "Pistol Creek (PSTM8), 6,043 ft", feed: "nws", lat: 47.21492, lon: -114.0287 },
      { id: "MTGTL", name: "Georgetown Lake (MTGTL), 6,338 ft", feed: "nws", lat: 46.191, lon: -113.3 },
      { id: "MTLPS", name: "I-90 Lookout Pass (MTLPS), 4,724 ft", feed: "nws", lat: 47.45357, lon: -115.69506 },
      { id: "MTMDP", name: "US-12 MacDonald Pass (MTMDP), 6,325 ft", feed: "nws", lat: 46.56148, lon: -112.30931 },
      { id: "ITD28", name: "Lolo Pass, US-12 (ITD28), 5,262 ft", feed: "nws", lat: 46.63592, lon: -114.58037 },
    ],
  },
  // WCMAC covers Snowbowl, Lost Trail and Lolo Pass; IPAC Lookout Pass (avalanche.org map-layer, read 2026-12-25)
  avalancheCenters: ["WCMAC", "IPAC"],
  map: {
    // every point: Lookout Pass in the west to Great Divide in the east, Lost Trail in the south to Lookout in the north
    photoBounds: [-115.8, 45.6, -112.25, 47.5],
    // the pass's forecast point (data/resorts.json)
    areas: [{ name: "Lolo Pass", center: [-114.5799, 46.6348] }],
  },
  bands: {
    // Treeline from USFS/NLCD Tree Canopy Cover 2025 over AWS Terrain Tiles (Terrarium z13, 250 ft bins, read
    // 2026-12-25). The Lolo Pass box tops out near 6,700 ft with canopy still near 36%, so it holds no treeline;
    // over the wider country round the pass (114.75-114.40 W, 46.45-46.75 N, the Bitterroot crest south of it)
    // mean canopy holds near 44% to 6,750 ft, then thins to under 10% (AutoATES "open") by 7,750 ft.
    ft: [6750, 7750],
  },
  terrain: {
    // a box round the pass
    boxes: {
      "Lolo Pass": [-114.67, 46.57, -114.49, 46.70],
    },
    areas: { "Lolo Pass": "Lolo Pass" },
  },
});
