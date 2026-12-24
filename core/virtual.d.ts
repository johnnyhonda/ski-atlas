// The modules the build generates for each site (core/build/vite-plugin.ts, build.ts, vitest.config.ts)
declare module "virtual:site" {
  const site: import("./config.ts").SiteConfig;
  export default site;
}
declare module "virtual:region-data" {
  export const calib: Record<string, any>;
  /** every point's calibration, by resort id */
  export const calibs: Record<string, Record<string, any>>;
  export const resortsCfg: Record<string, any>;
}
