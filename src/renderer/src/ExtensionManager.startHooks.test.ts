import { ProcessCanceled, UserCanceled } from "@vortex/shared/errors";
import { describe, expect, it, vi } from "vitest";

import ExtensionManager from "./ExtensionManager";
import type { IRunParameters } from "./types/IExtensionContext";
import { toBlue } from "./util/util";

vi.mock("./logging", () => ({ log: vi.fn<() => void>() }));

type StartHook = (input: IRunParameters) => PromiseLike<IRunParameters>;

// applyStartHooks only reads mStartHooks, so it runs against a stand-in for the
// manager rather than a fully constructed one.
function applyStartHooks(hooks: StartHook[], input: IRunParameters): Promise<IRunParameters> {
  const manager = {
    mStartHooks: hooks.map((hook, idx) => ({ priority: idx, id: `hook-${idx}`, hook })),
  };
  return Promise.resolve(ExtensionManager.prototype["applyStartHooks"].call(manager, input));
}

const input: IRunParameters = { executable: "game.exe", args: [], options: {} };

const bluebirdHook = (fn: (input: IRunParameters) => Promise<IRunParameters>): StartHook =>
  toBlue(fn);

describe("applyStartHooks", () => {
  it("runs hooks in order, passing each one the previous hook's parameters", async () => {
    const calls: string[] = [];
    const result = await applyStartHooks(
      [
        bluebirdHook((params) => {
          calls.push(`first:${params.args.join(",")}`);
          return Promise.resolve({ ...params, args: ["--a"] });
        }),
        bluebirdHook((params) => {
          calls.push(`second:${params.args.join(",")}`);
          return Promise.resolve({ ...params, args: [...params.args, "--b"] });
        }),
      ],
      input,
    );

    expect(calls).toEqual(["first:", "second:--a"]);
    expect(result.args).toEqual(["--a", "--b"]);
  });

  it("resolves with the input when there are no hooks", async () => {
    await expect(applyStartHooks([], input)).resolves.toBe(input);
  });

  it.each([
    ["UserCanceled", () => new UserCanceled()],
    ["ProcessCanceled", () => new ProcessCanceled("hook canceled")],
    ["any other error", () => new Error("hook failed")],
  ])("rejects with a Bluebird hook's %s and skips later hooks", async (_name, makeError) => {
    const error = makeError();
    const later = vi.fn<(params: IRunParameters) => Promise<IRunParameters>>((params) =>
      Promise.resolve(params),
    );

    await expect(
      applyStartHooks([bluebirdHook(() => Promise.reject(error)), bluebirdHook(later)], input),
    ).rejects.toBe(error);
    expect(later).not.toHaveBeenCalled();
  });

  it("accepts a native hook that resolves", async () => {
    const result = await applyStartHooks(
      [(params) => Promise.resolve({ ...params, args: ["--native"] })],
      input,
    );

    expect(result.args).toEqual(["--native"]);
  });

  // The app's own check-deployment hook, and any written as an async function
  it.each([
    ["UserCanceled", () => new UserCanceled()],
    ["ProcessCanceled", () => new ProcessCanceled("hook canceled")],
    ["any other error", () => new Error("hook failed")],
  ])("rejects with a native hook's %s and skips later hooks", async (_name, makeError) => {
    const error = makeError();
    const later = vi.fn<(params: IRunParameters) => Promise<IRunParameters>>((params) =>
      Promise.resolve(params),
    );

    await expect(applyStartHooks([() => Promise.reject(error), later], input)).rejects.toBe(error);
    expect(later).not.toHaveBeenCalled();
  });

  it("rejects when a hook throws instead of returning a promise", async () => {
    const error = new Error("hook threw");
    const throws = () => {
      throw error;
    };

    await expect(applyStartHooks([throws], input)).rejects.toBe(error);
  });
});
