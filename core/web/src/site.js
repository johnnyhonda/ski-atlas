// Values derived from the region's config (virtual:site) that several pages use.
import SITE from 'virtual:site';

const centers = SITE.region.avalancheCenters.map(id => SITE.atlas.avalancheCenters[id]);

// The region's avalanche centers: `general` covers the whole region (the last listed), `specific` are
// smaller centers whose zones sit inside it and win there (CBAC around Crested Butte)
export const avyCenters = {
  all: centers,
  general: centers[centers.length - 1],
  specific: centers.slice(0, -1),
  byId: id => SITE.atlas.avalancheCenters[id] || centers[centers.length - 1],
  zonesLabel: centers.length > 1 ? 'Avalanche zones' : `${centers[0].id} zones`,
};
