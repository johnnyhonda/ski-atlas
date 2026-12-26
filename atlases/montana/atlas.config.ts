// Montana: the landing page at skieratlas.com/montana/ and its regions at /montana/<region>/. The split follows
// Montana's avalanche centers (avalanche.org map-layer, read 2026-12-25), grouped the way the state's ski areas
// sit; areas no center covers go to the nearest region:
//   northwest     the Flathead Avalanche Center (Whitefish and Swan Ranges, Flathead Range & Glacier NP) and
//                 the Idaho Panhandle Avalanche Center's Montana zones (East Cabinets, Purcells): Whitefish,
//                 Blacktail, Turner, Teton Pass on the Rocky Mountain Front, and Marias Pass
//   west-central  the West Central Montana Avalanche Center (Rattlesnake, Bitterroot, Seeley Lake): Montana
//                 Snowbowl, Discovery, Lost Trail, Lookout Pass and Great Divide, and Lolo Pass (Maverick
//                 is closed for 2026-27 after the Sand Creek Fire)
//   southwest     the Gallatin National Forest Avalanche Center (Bridger, Gallatin and Madison Ranges, Lionhead,
//                 Cooke City): Big Sky, Bridger Bowl, Red Lodge, Showdown, and Hyalite and Cooke City
// The map stops at 108.5 W: east of it is plains with no ski area (Red Lodge, the farthest east, is at 109.55 W).
import { defineAtlas } from "../../core/config.ts";

export default defineAtlas({
  id: "montana",
  name: "Montana Ski Atlas",
  place: "Montana",
  state: "MT",
  // api.weather.gov/points (timeZone): America/Denver for every point but Lolo Pass, America/Boise (also
  // Mountain time, on the Idaho side)
  timeZone: "America/Denver",
  // Montana's boundary box (US Census cartographic boundary, cb_2023_us_state_20m: 44.36–49.0 N, 116.05–104.04 W)
  bounds: [-116.05, 44.36, -104.04, 49.0],
  avalancheCenters: {
    // avalanche.org public API (map-layer, read 2026-12-25): four zones (Flathead Range & Glacier NP, Northern
    // and Southern Whitefish Range, Swan Range), each linking flatheadavalanche.org/avalanche-forecast/#/<zone>;
    // no point deep link
    FAC: {
      id: "FAC",
      name: "Flathead Avalanche Center",
      home: "https://www.flatheadavalanche.org/",
    },
    // avalanche.org public API (map-layer, read 2026-12-25): five zones, two in Montana (East Cabinet Mountains,
    // Purcell Mountains) and Silver Valley & Bitterroot Mountains on the Idaho side of Lookout Pass, each linking
    // idahopanhandleavalanche.org/forecasts/#/<zone>; no point deep link
    IPAC: {
      id: "IPAC",
      name: "Idaho Panhandle Avalanche Center",
      home: "https://www.idahopanhandleavalanche.org/",
    },
    // avalanche.org public API (map-layer, read 2026-12-25): three zones (Rattlesnake, Bitterroot, Seeley Lake),
    // each linking missoulaavalanche.org/forecasts/#/<zone>; no point deep link
    WCMAC: {
      id: "WCMAC",
      name: "West Central Montana Avalanche Center",
      home: "https://missoulaavalanche.org/",
    },
    // avalanche.org public API (map-layer, read 2026-12-25): eight zones (Bridger Range, Northern and Southern
    // Gallatin, Northern and Southern Madison, Lionhead Area, Cooke City, Island Park), each linking
    // mtavalanche.com/avalanche-forecast#/<zone>; no point deep link
    GNFAC: {
      id: "GNFAC",
      name: "Gallatin National Forest Avalanche Center",
      home: "https://www.mtavalanche.com/",
    },
  },
  sources: {},
  regions: ["northwest", "west-central", "southwest"],
  landing: {
    description: "Snowfall forecasts, avalanche conditions and backcountry terrain for Montana's mountains: Whitefish and the northwest, Missoula and the Bitterroot, and Big Sky, Bridger and the southwest.",
    // core/tools/landing_relief.py renders it over Montana west of 108.5 W (the plains east of it left out)
    relief: { image: "img/montana-relief.webp", bounds: [-116.05, 44.36, -108.5, 49.0], width: 2400, height: 2152 },
    // phones keep every point in view: Lookout Pass and Turner by the Idaho line (0.044, 0.055 across the map)
    // to Red Lodge (0.887)
    keepInView: [0.02, 0.91],
    // the cartouches over open ground: the Northwest's on the plains east of the Rocky Mountain Front, the
    // Southwest's on the plains north of the Crazies and the Beartooths, West Central's over the Big Hole and
    // Beaverhead valleys south of the Pintlers
    cards: { northwest: { x: 0.78, y: 0.55 }, "west-central": { x: 0.72, y: 0.82 }, southwest: { x: 0.72, y: 0.3 } },
  },
});
