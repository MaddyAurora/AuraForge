import { NexusError } from "@nexusmods/nexus-api";
import jwt from "jsonwebtoken";
import { describe, expect, vi } from "vitest";

import { makeUserInfo } from "@/test-utils/builders";
import type { IHarnessFixtures } from "@/test-utils/harnessTest";
import { test } from "@/test-utils/harnessTest";
import { ProcessCanceled } from "@/util/CustomErrors";

import { clearOAuthCredentials, setOAuthCredentials } from "./actions/account";
import { ensureLoggedIn, MEMBERSHIP_ROLE, updateToken } from "./util";

/**
 * An access token as the site issues it. Only the payload matters here: nothing verifies the
 * signature, the account details are read straight out of the claims.
 */
const makeToken = (roles: string[] = []) =>
  jwt.sign(
    {
      application_id: 1,
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      iss: "nexusmods",
      jti: "a-token-id",
      sub: "7",
      user: {
        group_id: 1,
        id: 7,
        joined: 0,
        membership_roles: roles,
        other_group_ids: "",
        permissions: {},
        premium_expiry: 0,
        age_verified: true,
        username: "Ada",
      },
    },
    "not-verified-here",
  );

const credentials = (roles: string[] = []) => ({
  fingerprint: "a-fingerprint",
  refreshToken: "a-refresh-token",
  token: makeToken(roles),
});

/** A nexus connection whose account lookup fails the way `err` says. */
const makeNexus = (err: Error) => {
  const setTokenProvider = vi.fn().mockResolvedValue(undefined);
  const getUserInfo = vi.fn().mockRejectedValue(err);

  return { nexus: { setTokenProvider, getUserInfo } as never, setTokenProvider, getUserInfo };
};

const refused = (statusCode: number) =>
  new NexusError("Unauthorized", statusCode, "https://api.nexusmods.com", "unauthorized");

/**
 * What the OAuth token endpoint answers a refresh with a dead refresh token (revoked, or rotated
 * away by another install). The session attempts the refresh on behalf of the request that hit
 * the expired access token, and that request fails with this in place of the site's 401.
 */
const deadRefreshToken = () =>
  new NexusError(
    "invalid_grant",
    400,
    "https://users.nexusmods.com/oauth/token",
    "invalid_grant",
    "The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.",
  );

const storedCredentials = (harness: ReturnType<IHarnessFixtures["makeApi"]>) =>
  harness.getState().confidential.account["nexus"].OAuthCredentials;

/**
 * Validating the session means looking the account up over the network, so most of the ways
 * that call can fail say nothing about the session. Only the site turning the credentials down
 * means the user has to log in again — and clearing the account on anything else read as signed
 * in to the header and signed out to the user: no account menu, and no login button either.
 */
describe("updateToken", () => {
  describe("when the site refuses the login", () => {
    test.for([401, 403])("clears the account on %i", async (statusCode, { makeApi }) => {
      const harness = makeApi({ userInfo: makeUserInfo({ name: "Ada" }) });
      const { nexus } = makeNexus(refused(statusCode));

      await updateToken(harness.api, nexus, credentials());

      expect(harness.getState().persistent["nexus"].userInfo).toBeUndefined();
      expect(storedCredentials(harness)).toBeUndefined();
      expect(harness.errorNotifications).toEqual([
        expect.objectContaining({ title: "Authentication failed, please log in again" }),
      ]);
    });

    test("signs out when the refresh token is dead", async ({ makeApi }) => {
      const harness = makeApi({ userInfo: makeUserInfo({ name: "Ada" }) });
      const { nexus } = makeNexus(deadRefreshToken());

      await updateToken(harness.api, nexus, credentials());

      expect(harness.getState().persistent["nexus"].userInfo).toBeUndefined();
      expect(storedCredentials(harness)).toBeUndefined();
      expect(harness.errorNotifications).toEqual([
        expect.objectContaining({ title: "Authentication failed, please log in again" }),
      ]);
    });
  });

  describe("when the request just fails", () => {
    // the Disableable proxy stands in for every request while the network is down
    test("keeps the known account offline", async ({ makeApi }) => {
      const harness = makeApi({ userInfo: makeUserInfo({ name: "Ada" }) });
      const { nexus } = makeNexus(new ProcessCanceled("network disconnected: getUserInfo"));

      await updateToken(harness.api, nexus, credentials());

      expect(harness.getState().persistent["nexus"].userInfo?.name).toBe("Ada");
      expect(harness.errorNotifications).toEqual([]);
    });

    test("keeps the known account when the site errors", async ({ makeApi }) => {
      const harness = makeApi({ userInfo: makeUserInfo({ name: "Ada" }) });
      const { nexus } = makeNexus(refused(500));

      await updateToken(harness.api, nexus, credentials());

      expect(harness.getState().persistent["nexus"].userInfo?.name).toBe("Ada");
      expect(storedCredentials(harness)).toBeDefined();
      expect(harness.errorNotifications).toEqual([]);
    });

    test("falls back to the account the token describes when nothing is stored", async ({
      makeApi,
    }) => {
      const harness = makeApi({ userInfo: undefined });
      const socketError = Object.assign(new Error("getaddrinfo ENOTFOUND api.nexusmods.com"), {
        code: "ENOTFOUND",
      });
      const { nexus } = makeNexus(socketError);

      await updateToken(harness.api, nexus, credentials([MEMBERSHIP_ROLE.premium]));

      expect(harness.getState().persistent["nexus"].userInfo).toMatchObject({
        name: "Ada",
        userId: 7,
        isPremium: true,
      });
      expect(harness.errorNotifications).toEqual([]);
    });
  });

  describe("when the site accepts the login", () => {
    /** A nexus connection that reads the account back, as the site answers a valid session. */
    const accepting = () =>
      ({
        setTokenProvider: vi.fn().mockResolvedValue(undefined),
        getUserInfo: vi.fn().mockResolvedValue({
          sub: "7",
          name: "Ada",
          email: "",
          avatar: "",
          membership_roles: [],
          preferences: {},
        }),
      }) as never;

    /** What the login dialog does: store the new session, which hands it to updateToken. */
    const storeSession = (harness: ReturnType<IHarnessFixtures["makeApi"]>) => {
      const session = credentials();
      harness.api.store.dispatch(
        setOAuthCredentials(session.token, session.refreshToken, session.fingerprint),
      );
      return session;
    };

    test("announces the login", async ({ makeApi }) => {
      const harness = makeApi({ userInfo: undefined });
      const logins: unknown[] = [];
      harness.api.events.on("did-login", (err: unknown) => logins.push(err));

      expect(await updateToken(harness.api, accepting(), storeSession(harness))).toBe(true);

      expect(logins).toEqual([null]);
    });

    // managing a game whose support is a stub signs in first, then downloads the extension
    test("lets a caller waiting on the login carry on", async ({ makeApi }) => {
      const harness = makeApi({ userInfo: undefined });
      harness.api.store.dispatch(clearOAuthCredentials(null));
      const waiting = ensureLoggedIn(harness.api);

      await updateToken(harness.api, accepting(), storeSession(harness));

      await expect(waiting).resolves.toBeUndefined();
    });
  });
});
