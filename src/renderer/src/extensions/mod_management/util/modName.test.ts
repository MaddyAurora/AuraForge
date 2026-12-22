import { describe, expect, it } from "vitest";

import modName, { withoutArchiveEnding } from "./modName";

const mod = (attributes: object) => ({ attributes, installationPath: "folder" });

describe("withoutArchiveEnding", () => {
  it.each([
    ["Better Roads.zip", "Better Roads"],
    ["Better Roads.7Z", "Better Roads"],
    ["Better Roads 1.2.rar", "Better Roads 1.2"],
    ["Better Roads.zip.7z", "Better Roads.zip"],
    ["Better Roads 1.2", "Better Roads 1.2"],
    ["Zip lines", "Zip lines"],
    [".zip", ".zip"],
    ["", ""],
  ])("shows %j as %j", (name, shown) => {
    expect(withoutArchiveEnding(name)).toBe(shown);
  });
});

describe("modName", () => {
  it("leaves out the ending of the file a mod was installed from", () => {
    expect(modName(mod({ logicalFileName: "Better Roads.zip" }))).toBe("Better Roads");
    expect(modName(mod({ fileName: "Better Roads.7z", version: "2" }), { version: true })).toBe(
      "Better Roads (v2)",
    );
  });

  it("keeps a name the user gave as it is", () => {
    expect(modName(mod({ customFileName: "My.zip", logicalFileName: "Other.zip" }))).toBe("My.zip");
  });

  it("falls back to the folder when there's no name", () => {
    expect(modName(mod({}))).toBe("folder");
  });
});
