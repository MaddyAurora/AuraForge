import { describe, expect, it } from "vitest";

import { isDownloadFromNexus, isFromNexus } from "./fromNexus";

describe("isFromNexus", () => {
  it.each([
    ["a mod from Nexus Mods", { source: "nexus" }, "", true],
    ["one identified there, without a saved source", { modId: 12 }, "", true],
    ["one installed from a file", { fileName: "a.zip" }, "", false],
    ["one without details", undefined, "", false],
    ["one from another website", { source: "website" }, "", false],
    ["one whose source was changed by hand", { source: "unsupported", modId: 12 }, "", false],
    ["a collection made here", { source: "user-generated" }, "collection", true],
  ])("%s", (_name, attributes, type, expected) => {
    expect(isFromNexus({ attributes, type })).toBe(expected);
  });
});

describe("isDownloadFromNexus", () => {
  it.each([
    ["one from Nexus Mods", { source: "nexus" }, true],
    ["one identified there", { nexus: { ids: { modId: 12 } } }, true],
    ["one added by hand", {}, false],
    ["one without details", undefined, false],
  ])("%s", (_name, modInfo, expected) => {
    expect(isDownloadFromNexus({ modInfo } as Parameters<typeof isDownloadFromNexus>[0])).toBe(
      expected,
    );
  });
});
