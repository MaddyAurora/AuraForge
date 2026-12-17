import { describe, expect, it } from "vitest";

import { outsideGuard } from "./breakaway";

const game = "G:\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe";
const helper = ["C:\\Python\\python.exe", "-I", "B:\\AuraForge\\dev\\windows\\breakaway.py"];

describe("outsideGuard", () => {
  it("starts the program as it is outside the guard", () => {
    expect(outsideGuard(game, ["-modded"], {})).toEqual({ executable: game, args: ["-modded"] });
  });

  it("starts the program through the guard's helper", () => {
    expect(
      outsideGuard(game, ["-modded"], { AURAFORGE_BREAKAWAY: JSON.stringify(helper) }),
    ).toEqual({ executable: helper[0], args: [...helper.slice(1), game, "-modded"] });
  });

  it.each(["not json", "[]", '[""]', "[1]", '"python"'])(
    "ignores a helper it can't read: %s",
    (raw) => {
      expect(outsideGuard(game, [], { AURAFORGE_BREAKAWAY: raw })).toEqual({
        executable: game,
        args: [],
      });
    },
  );
});
