// Unit tests (yarn test). virtual:site is whatever the test puts in globalThis.__SITE__ before
// importing a module (test/unit/helpers.ts loadSiteModules), so one run can check every region.
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [{
    name: "test-virtual-site",
    resolveId(id) { if (id === "virtual:site" || id === "virtual:region-data") return `\0${id}`; },
    load(id) {
      if (id === "\0virtual:site") return "export default globalThis.__SITE__;";
      if (id === "\0virtual:region-data") return "export const calib = globalThis.__REGION_DATA__.calib; export const calibs = globalThis.__REGION_DATA__.calibs || {}; export const resortsCfg = globalThis.__REGION_DATA__.resortsCfg;";
    },
  }],
  test: { include: ["test/unit/**/*.test.ts"], testTimeout: 30000 },
});
