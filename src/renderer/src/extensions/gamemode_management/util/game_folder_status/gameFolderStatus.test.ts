import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { missingReason, useMissingGameFolders } from "./gameFolderStatus";

const disk = (...present: string[]) => {
  const set = new Set(present);
  return (target: string) => Promise.resolve(set.has(target));
};

describe("missingReason", () => {
  it("says a game with no folder set has no location", async () => {
    expect(await missingReason(undefined, disk())).toBe("location");
    expect(await missingReason("", disk())).toBe("location");
  });

  it("finds nothing wrong with a folder that's there", async () => {
    expect(
      await missingReason("G:\\Games\\Cyberpunk", disk("G:\\Games\\Cyberpunk")),
    ).toBeUndefined();
  });

  it("blames the drive when the drive is gone too", async () => {
    expect(await missingReason("G:\\Games\\Cyberpunk", disk())).toBe("drive");
  });

  it("blames the folder when the drive is there", async () => {
    expect(await missingReason("G:\\Games\\Cyberpunk", disk("G:\\"))).toBe("folder");
  });
});

describe("useMissingGameFolders", () => {
  it("lists only the games whose folder is missing, and checks again on focus", async () => {
    let present = new Set(["C:\\", "C:\\Games\\Starfield"]);
    const exists = (target: string) => Promise.resolve(present.has(target));
    const paths = { starfield: "C:\\Games\\Starfield", cyberpunk: "G:\\Games\\Cyberpunk" };

    const { result } = renderHook(() => useMissingGameFolders(paths, exists));
    await waitFor(() => expect(result.current).toEqual({ cyberpunk: "drive" }));

    // the drive is plugged back in
    present = new Set([...present, "G:\\", "G:\\Games\\Cyberpunk"]);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(result.current).toEqual({}));
  });
});
