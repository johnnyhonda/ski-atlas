// CloudFront keeps serving its copy for a day when the Lambda fails (core/infra/stale-if-error.mjs, used by lambda-handler.mjs): only
// good, cacheable answers get stale-if-error
import { describe, expect, it } from "vitest";
import { withStaleIfError } from "../../core/infra/stale-if-error.mjs";

describe("stale-if-error", () => {
  it("is added to a cacheable answer", () => {
    expect(withStaleIfError(200, { "cache-control": "public, max-age=1800" })["cache-control"]).toBe("public, max-age=1800, stale-if-error=86400");
  });
  it("leaves errors, uncacheable answers and ones that already say alone", () => {
    expect(withStaleIfError(404, { "cache-control": "public, max-age=3600" })["cache-control"]).toBe("public, max-age=3600");
    expect(withStaleIfError(502, { "cache-control": "public, max-age=30" })["cache-control"]).toBe("public, max-age=30");
    expect(withStaleIfError(200, { "cache-control": "no-store" })["cache-control"]).toBe("no-store");
    expect(withStaleIfError(200, { "cache-control": "public, max-age=0" })["cache-control"]).toBe("public, max-age=0");
    expect(withStaleIfError(200, { "cache-control": "public, max-age=60, stale-if-error=5" })["cache-control"]).toBe("public, max-age=60, stale-if-error=5");
  });
});
