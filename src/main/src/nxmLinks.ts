import { readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";

import { app } from "electron";
import winapi from "winapi-bindings";

import { log } from "./logging";

const PROTOCOL = "nxm";
const COMMAND_KEY = `Software\\Classes\\${PROTOCOL}\\shell\\open\\command`;

/** Who had the links before AuraForge took them, kept in its own folder. */
interface IClaim {
  previous?: string;
  /** What AuraForge put there itself, to recognize it after its folder has moved. */
  ours: string;
}

const claimFile = () => path.join(app.getPath("userData"), "nxm-links.json");

/** How Windows starts this AuraForge with a link; `-d` is what the link comes after. */
const startCommand = (): [string, string[]] => [
  process.execPath,
  app.isPackaged ? ["-d"] : [path.resolve(app.getAppPath()), "-d"],
];

const currentCommand = (): string | undefined => {
  try {
    const { value } = winapi.RegGetValue("HKEY_CURRENT_USER", COMMAND_KEY, "");
    return typeof value === "string" && value !== "" ? value : undefined;
  } catch {
    // nothing opens these links
    return undefined;
  }
};

const readClaim = (): IClaim | undefined => {
  try {
    return JSON.parse(readFileSync(claimFile(), "utf8")) as IClaim;
  } catch {
    return undefined;
  }
};

const isOurs = () => app.isDefaultProtocolClient(PROTOCOL, ...startCommand());

const take = (): string => {
  if (!app.setAsDefaultProtocolClient(PROTOCOL, ...startCommand())) {
    throw new Error("Windows didn't accept AuraForge for these links");
  }
  return currentCommand() ?? "";
};

/** Whether the download buttons on Nexus Mods open this AuraForge. */
export const opensNxmLinks = (): boolean => process.platform === "win32" && isOurs();

/**
 * AuraForge: takes over the "Mod manager download" links, only ever because the user switched it
 * on, as it's a Windows setting outside AuraForge's folder. The program that had them is written
 * down first, so switching it off can give them back.
 */
export function claimNxmLinks(): void {
  if (process.platform !== "win32" || isOurs()) {
    return;
  }
  const previous = currentCommand();
  const known = readClaim();
  // our own entry from another folder isn't someone to give them back to
  const kept = known !== undefined && previous === known.ours ? known.previous : previous;
  writeFileSync(claimFile(), JSON.stringify({ previous: kept, ours: "" } satisfies IClaim));
  const ours = take();
  writeFileSync(claimFile(), JSON.stringify({ previous: kept, ours } satisfies IClaim));
  log("info", "opening nxm links from now on");
}

/** Gives the links back to the program that had them; ones another program took since stay there. */
export function releaseNxmLinks(): void {
  if (process.platform !== "win32") {
    return;
  }
  const claim = readClaim();
  if (isOurs()) {
    if (claim?.previous !== undefined) {
      winapi.RegSetKeyValue("HKEY_CURRENT_USER", COMMAND_KEY, "", claim.previous);
    } else {
      app.removeAsDefaultProtocolClient(PROTOCOL, ...startCommand());
    }
    log("info", "gave the nxm links back");
  }
  rmSync(claimFile(), { force: true });
}

/** Points the links at AuraForge's new folder, when they still go to where it was before. */
export function followMovedFolder(): void {
  try {
    const claim = process.platform === "win32" ? readClaim() : undefined;
    if (claim !== undefined && claim.ours !== "" && !isOurs() && currentCommand() === claim.ours) {
      claimNxmLinks();
    }
  } catch (err) {
    log("warn", "couldn't update the nxm links", err);
  }
}
