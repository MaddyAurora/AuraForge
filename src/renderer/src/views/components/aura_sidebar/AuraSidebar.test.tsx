import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const page = (id: string, title = id) => ({ id, title, icon: "", group: "global" });

const nav = vi.hoisted(() => ({
  profile: { id: "p1", name: "Default", gameId: "cyberpunk2077" } as unknown,
  mainPage: "Mods",
  dispatch: vi.fn(),
  selectDownloads: vi.fn(),
  selectGame: vi.fn(),
  deploy: vi.fn(),
  needToDeploy: false,
  autoDeploy: false,
}));

vi.mock("../Spine/SpineContext", () => ({
  useSpineContext: () => ({
    gamePages: [page("Mods"), page("Health check")],
    homePages: [page("Games"), page("auraforge-history", "History"), page("Design System")],
    selectDownloads: nav.selectDownloads,
    selectGame: nav.selectGame,
  }),
}));
vi.mock("@/contexts", () => ({
  usePagesContext: () => ({ mainPage: nav.mainPage }),
  useWindowContext: () => ({ menuIsCollapsed: false }),
}));
vi.mock("@/extensions/profile_management/selectors", () => ({
  activeProfile: () => nav.profile,
}));
vi.mock("./useManagedGames", () => ({
  useManagedGames: () => [
    { id: "cyberpunk2077", name: "Cyberpunk 2077" },
    { id: "starfield", name: "Starfield" },
  ],
}));
vi.mock("@/extensions/gamemode_management/util/game_cover/gameCover", () => ({
  gameCover: () => undefined,
  coverURL: () => undefined,
}));
vi.mock("./useModCounts", () => ({
  useModCounts: () => ({ cyberpunk2077: { enabled: 6, total: 8 } }),
}));
vi.mock("@/extensions/mod_management/hooks/useDeployMods.hook", () => ({
  useDeployMods: () => ({
    needToDeploy: nav.needToDeploy,
    autoDeploy: nav.autoDeploy,
    deploy: nav.deploy,
  }),
}));
vi.mock("../Spine/utils", () => ({
  formatGameDisplayName: (name: string) => name,
  getGameImageUrls: () => ({ cacheKey: "k", sources: [], preferred: undefined }),
  useGameImage: () => ({ src: undefined, exhausted: true, onError: vi.fn(), onLoad: vi.fn() }),
}));
vi.mock("../../../util/selectors", () => ({ discovered: () => ({}) }));
vi.mock("react-redux", () => ({
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
  useDispatch: () => nav.dispatch,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (text: string, options?: { replace?: Record<string, string | number> }) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(options?.replace?.[key] ?? "")),
  }),
}));
vi.mock("../Spine/notifications/Notifications", () => ({ Notifications: () => null }));
vi.mock("@/views/layout/menu/components/game_actions/GameActions", () => ({
  GameActions: () => null,
}));
vi.mock("@/views/layout/menu/context/ToolsContext", () => ({
  ToolsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { AuraSidebar } from "./AuraSidebar";

describe("AuraSidebar", () => {
  beforeEach(() => {
    nav.dispatch.mockClear();
    nav.selectDownloads.mockClear();
    nav.selectGame.mockClear();
    nav.deploy.mockClear();
    nav.needToDeploy = false;
    nav.autoDeploy = false;
    nav.profile = { id: "p1", name: "Default", gameId: "cyberpunk2077" };
    nav.mainPage = "Mods";
  });

  it("lists this game's pages and the app's together, with the game and profile on top", () => {
    render(<AuraSidebar />);

    expect(screen.getByText("This game")).toBeInTheDocument();
    expect(screen.getByText("App")).toBeInTheDocument();
    for (const name of ["Mods", "Health check", "Downloads", "Games", "History"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    const switcher = screen.getByTestId("aura-game-switcher");
    expect(switcher).toHaveTextContent("Cyberpunk 2077");
    expect(switcher).toHaveTextContent("Default6 of 8 enabled");
  });

  it("says which page is showing, for a screen reader as well as by colour", () => {
    render(<AuraSidebar />);

    expect(screen.getByRole("button", { name: "Mods" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "History" })).not.toHaveAttribute("aria-current");
  });

  it("keeps developer pages folded away until asked for", () => {
    render(<AuraSidebar />);

    expect(screen.queryByRole("button", { name: "Design System" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Developer" }));
    expect(screen.getByRole("button", { name: "Design System" })).toBeInTheDocument();
  });

  it("opens a page on click and Downloads for the active game", () => {
    render(<AuraSidebar />);

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(nav.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({ page: "auraforge-history" }) }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Downloads" }));
    expect(nav.selectDownloads).toHaveBeenCalledWith("cyberpunk2077");
  });

  it("drops the game section when no game is active", () => {
    nav.profile = undefined;
    render(<AuraSidebar />);

    expect(screen.queryByText("This game")).toBeNull();
    expect(screen.getByTestId("aura-game-switcher")).toHaveTextContent("Choose a game");
    expect(screen.getByRole("button", { name: "Downloads" })).toBeInTheDocument();
  });

  it("switches games from the game card's list", () => {
    render(<AuraSidebar />);

    fireEvent.click(screen.getByRole("button", { name: /Cyberpunk 2077/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Cyberpunk 2077/ }));
    expect(nav.selectGame).toHaveBeenCalledWith("cyberpunk2077");
  });

  it("says how many mods each game in the list enables", () => {
    render(<AuraSidebar />);

    fireEvent.click(screen.getByRole("button", { name: /Cyberpunk 2077/ }));
    expect(screen.getByRole("menuitem", { name: /Cyberpunk 2077/ })).toHaveTextContent(
      "6 of 8 enabled",
    );
    expect(screen.getByRole("menuitem", { name: "Starfield" })).not.toHaveTextContent("enabled");
  });

  describe("leaving a game with changes still to deploy", () => {
    const pickStarfield = () => {
      fireEvent.click(screen.getByRole("button", { name: /Cyberpunk 2077/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Starfield" }));
    };

    it("asks first, and switches when told to", () => {
      nav.needToDeploy = true;
      render(<AuraSidebar />);

      pickStarfield();
      expect(nav.selectGame).not.toHaveBeenCalled();
      expect(screen.getByTestId("aura-switch-pending")).toHaveTextContent(
        "Cyberpunk 2077 has changes waiting to deploy",
      );

      fireEvent.click(screen.getByRole("button", { name: "Switch anyway" }));
      expect(nav.selectGame).toHaveBeenCalledWith("starfield");
      expect(screen.queryByTestId("aura-switch-pending")).toBeNull();
    });

    it("deploys and stays when asked to deploy first", () => {
      nav.needToDeploy = true;
      render(<AuraSidebar />);

      pickStarfield();
      fireEvent.click(screen.getByRole("button", { name: "Deploy first" }));

      expect(nav.deploy).toHaveBeenCalledTimes(1);
      expect(nav.selectGame).not.toHaveBeenCalled();
      expect(screen.queryByTestId("aura-switch-pending")).toBeNull();
    });

    it("doesn't ask when changes deploy on their own, or for the same game", () => {
      nav.needToDeploy = true;
      nav.autoDeploy = true;
      render(<AuraSidebar />);

      pickStarfield();
      expect(nav.selectGame).toHaveBeenCalledWith("starfield");
    });
  });
});
