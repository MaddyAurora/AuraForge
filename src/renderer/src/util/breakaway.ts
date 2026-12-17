/**
 * The development launcher (`dev/windows/guard.py`) runs AuraForge inside a Windows job that caps
 * its memory and CPU, and everything AuraForge starts would inherit those caps. A game can't run in
 * them, so the guard names a helper in AURAFORGE_BREAKAWAY that starts a program outside the job and
 * waits for it. Outside the guard the variable is unset and programs start as they are.
 */
export function outsideGuard(
  executable: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): { executable: string; args: string[] } {
  const launcher = parseLauncher(env["AURAFORGE_BREAKAWAY"]);
  if (launcher === undefined) {
    return { executable, args };
  }
  return { executable: launcher[0], args: [...launcher.slice(1), executable, ...args] };
}

function parseLauncher(raw: string | undefined): string[] | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every((part) => typeof part === "string" && part.length > 0)
      ? (parsed as string[])
      : undefined;
  } catch {
    return undefined;
  }
}
