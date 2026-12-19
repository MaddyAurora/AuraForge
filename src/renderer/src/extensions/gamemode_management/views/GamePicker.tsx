import type { IGameListEntry } from "@nexusmods/nexus-api";
import { NexusGameDomain } from "@vortex/shared";
import { ratio } from "fuzzball";
import memoizeOne from "memoize-one";
import React, { type ComponentClass, useMemo, useRef, useState } from "react";
import type { WithTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useFlag } from "@/contexts/FlagsContext";
import type { IAvailableExtension } from "@/types/extensions";
import type { IExtensionState } from "@/types/IState";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Search } from "@/ui/components/search/Search";
import { Toolbar } from "@/ui/components/toolbar/Toolbar";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { ToolbarGroup } from "@/ui/components/toolbar/ToolbarGroup";
import { isContributed } from "@/util/isContributed";
import { Page } from "@/views/components/Page/Page";
import { PageHeader } from "@/views/components/Page/PageHeader";
import { PageScroll } from "@/views/components/Page/PageScroll";

import { connect, translate } from "../../../controls/ComponentEx";
import { activeGameId } from "../../../util/selectors";
import { convertGameIdReverse, nexusGameId } from "../../nexus_integration/util/convertGameId";
import type { IProfile } from "../../profile_management/types/IProfile";
import { setShowHiddenGames } from "../actions/session";
import { setPickerLayout, setSortManaged, setSortUnmanaged } from "../actions/settings";
import { AddedGames } from "../components/added_games/AddedGames";
import { DetectedGames } from "../components/detected_games/DetectedGames";
import { Section } from "../components/section/Section";
import { SupportedGames } from "../components/supported_games/SupportedGames";
import { UnavailableGames } from "../components/unavailable_games/UnavailableGames";
import {
  DEFAULT_PICKER_LAYOUT,
  useDisplayOptionsAction,
} from "../hooks/useDisplayOptionsAction.hook";
import { catalogExtensionGameIds } from "../selectors";
import type { IDetectedGame } from "../types/IDetectedGame";
import type { IDiscoveryResult } from "../types/IDiscoveryResult";
import type { IGameStored } from "../types/IGameStored";
import { detectedInternalId } from "../util/detected_games/detectedInternalId";
import { detectedStore } from "../util/detected_games/detectedStore";
import {
  isListableDetectedGame,
  tierZeroCandidateId,
} from "../util/detected_games/listableDetectedIds";
import { locallyDetectedGames } from "../util/detected_games/locallyDetectedGames";
import {
  type MissingReason,
  useMissingGameFolders,
} from "../util/game_folder_status/gameFolderStatus";
import { byRecentlyUsed } from "../util/recentlyUsed";

/**
 * A tile on the page. One for a game nothing is registered for carries the extension the
 * catalog has for it, to offer for download.
 */
type GameTile = IGameStored & { extension?: IAvailableExtension };

const gameFromDiscovery = (id: string, discovered: IDiscoveryResult): IGameStored => ({
  id,
  name: discovered.name ?? id,
  shortName: discovered.shortName,
  executable: discovered.executable,
  extensionPath: discovered.extensionPath,
  logo: discovered.logo,
  requiredFiles: [],
  supportedTools: [],
});

const byGameName = (lhs: IGameStored, rhs: IGameStored): number => lhs.name.localeCompare(rhs.name);

interface IBaseProps {
  active?: boolean;
  pageId?: string;
  secondary?: boolean;
  onRefreshGameInfo: (gameId: string) => PromiseLike<void>;
  onBrowseGameLocation: (gameId: string) => PromiseLike<void>;
  nexusGames: IGameListEntry[];
}

interface IConnectedProps {
  discoveredGames: { [id: string]: IDiscoveryResult };
  profiles: { [profileId: string]: IProfile };
  knownGames: IGameStored[];
  gameMode: string;
  pickerLayout: "list" | "small" | "large";
  extensions: IAvailableExtension[];
  extensionsInstalled: { [extId: string]: IExtensionState };
  sortManaged: string;
  sortUnmanaged: string;
  showHidden: boolean;
  detectedGames: IDetectedGame[];
  favouriteGames: number[];
}

interface IActionProps {
  onSetPickerLayout: (layout: "list" | "small" | "large") => void;
  onSetSortManaged: (sorting: string) => void;
  onSetSortUnmanaged: (sorting: string) => void;
  onSetShowHidden: (show: boolean) => void;
}

type IProps = IBaseProps & IConnectedProps & IActionProps & WithTranslation;

// "PAYDAY 2" vs "Payday 2" or "Resident Evil: Village" vs "Resident Evil Village" are 100 similar
// "Final Fantasy 7 Remake" vs "Final Fantasy VII Remake" are 91 similar
const SIMILARITY_RATIO = 90;
/**
 * picker/configuration for game modes
 */
const GamePicker = ({
  t,
  active,
  pageId,
  discoveredGames,
  extensions,
  extensionsInstalled,
  knownGames,
  pickerLayout,
  profiles,
  sortManaged,
  sortUnmanaged,
  showHidden,
  gameMode,
  detectedGames,
  favouriteGames,
  nexusGames,
  onRefreshGameInfo,
  onBrowseGameLocation,
  onSetPickerLayout,
  onSetSortManaged,
  onSetSortUnmanaged,
  onSetShowHidden,
}: IProps) => {
  const [currentFilterValue, setCurrentFilterValue] = useState("");
  // AuraForge: the supported games have a search of their own; the page's searches only the
  // games installed here, the ones added and the ones found.
  const [supportedFilterValue, setSupportedFilterValue] = useState("");
  // AuraForge: the full list of supported games waits behind Add a game, or a search.
  const [showSupported, setShowSupported] = useState(false);

  // a game the endpoint gave no extension for is only listable when no extension in
  // the catalog provides one, else the supported section keeps its download flow
  const tierZeroAllowed = useFlag("vortex-tier-0-game-support") !== undefined;
  const extensionGameIds = useSelector(catalogExtensionGameIds);
  const detectedListOptions = useMemo(
    () => ({ allowTierZero: tierZeroAllowed, extensionGameIds }),
    [tierZeroAllowed, extensionGameIds],
  );

  const nameLookupRef = useRef<{ [name: string]: string }>({});
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const supportedSectionRef = useRef<HTMLDivElement>(null);

  const nexusGameById = useMemo(
    () =>
      memoizeOne((gameList: IGameListEntry[]) =>
        gameList.reduce<{ [id: string]: IGameListEntry }>((prev, entry) => {
          prev[entry.domain_name] = entry;
          return prev;
        }, {}),
      ),
    [],
  );

  const nexusGameByName = useMemo(
    () =>
      memoizeOne((gameList: IGameListEntry[]) =>
        gameList.reduce<{ [name: string]: IGameListEntry }>((prev, entry) => {
          prev[entry.name] = entry;
          return prev;
        }, {}),
      ),
    [],
  );

  // the detected-games response identifies games by the numeric Nexus id
  const nexusGameByNexusId = useMemo(
    () =>
      memoizeOne((gameList: IGameListEntry[]) =>
        gameList.reduce<Map<number, IGameListEntry>>((prev, entry) => {
          prev.set(entry.id, entry);
          return prev;
        }, new Map<number, IGameListEntry>()),
      ),
    [],
  );

  const getTabGameNumber = (
    unfiltered: IGameStored[],
    filtered: IGameStored[],
    filter = currentFilterValue,
  ): string => (filter ? `${filtered.length}/${unfiltered.length}` : `${unfiltered.length}`);

  const matches =
    (filter: string) =>
    (game: IGameStored): boolean =>
      !filter || game.name?.toLowerCase().includes(filter.toLowerCase());
  const applyGameFilter = matches(currentFilterValue);

  const lookupName = (input: string): string => {
    if (nameLookupRef.current[input] === undefined) {
      const exactMatch = nexusGames.find((i) => i.name === input);
      if (exactMatch !== undefined) {
        nameLookupRef.current[input] = input;
      } else {
        const sorted = nexusGames
          .map((item) => ({ item, ratio: ratio(item.name, input) }))
          .filter((iter) => iter.ratio > SIMILARITY_RATIO)
          .sort((lhs, rhs) => rhs.ratio - lhs.ratio);

        nameLookupRef.current[input] = sorted.length > 0 ? sorted[0].item.name : input;
      }
    }

    return nameLookupRef.current[input];
  };

  const identifyGame = (game: IGameStored): IGameListEntry =>
    nexusGameById(nexusGames)[nexusGameId(game)] ??
    nexusGameByName(nexusGames)[lookupName(game.name)];

  const approvedTime = (game: IGameStored): number => identifyGame(game)?.approved_date ?? 0;

  const byRecent = (lhs: IGameStored, rhs: IGameStored): number =>
    approvedTime(rhs) - approvedTime(lhs);

  const gameFileCount = (game: IGameStored): number => identifyGame(game)?.downloads ?? 0;

  const byPopular = (lhs: IGameStored, rhs: IGameStored): number =>
    gameFileCount(rhs) - gameFileCount(lhs);

  const sortBy = (sortMode: string) =>
    ({
      recentlyused: byRecentlyUsed(profiles),
      recent: byRecent,
      popular: byPopular,
    })[sortMode] ?? byGameName;

  const installedExtIds = new Set(Object.values(extensionsInstalled).map((ext) => ext.modId));
  const installedNames = new Set(Object.values(extensionsInstalled).map((ext) => ext.name));

  // figuring out if a manually installed extension corresponds to a remotely available extension
  // isn't trivial, because the unique id and the game name stored in the extension list are both
  // assigned by us, when we compile it, there is no id in the original author-provided info.json
  // because we can't rely on authors to be consistent here.
  // Therefore we will also filter out based on game name, meaning there can only be one entry
  // for each game name, the one installed locally taking precedence.
  const installedGameNames = new Set(knownGames.map((game) => game.name.replace(/\t/g, " ")));

  // contains the extensions we don't have installed locally
  const extensionsUninstalled = extensions
    .filter((ext) => ext.type === "game")
    .filter(
      (ext) =>
        !installedExtIds.has(ext.modId) &&
        !installedNames.has(ext.name) &&
        !installedGameNames.has(ext.gameName),
    );

  // TODO: lots of computation and it doesn't actually change except through discovery
  //   or when adding a profile
  const displayedGames: IGameStored[] =
    showHidden || !!currentFilterValue || !!supportedFilterValue
      ? knownGames
      : knownGames.filter((game: IGameStored) => !(discoveredGames[game.id]?.hidden ?? false));

  const profileGames = new Set<string>(
    Object.keys(profiles).map((profileId: string) => profiles[profileId].gameId),
  );

  const managedGameList: IGameStored[] = [];
  const supportedGameList: GameTile[] = [];
  // AuraForge: added games with no folder set; they're shown as unavailable, not as unsupported
  const unlocatedGameList: IGameStored[] = [];

  displayedGames.forEach((game: IGameStored) => {
    if (discoveredGames[game.id]?.path !== undefined) {
      // games the user hasn't added go to the detected section, further down
      if (profileGames.has(game.id)) {
        managedGameList.push(game);
      }
    } else if (profileGames.has(game.id)) {
      unlocatedGameList.push(game);
    } else {
      supportedGameList.push(game);
    }
  });

  supportedGameList.push(
    ...extensionsUninstalled
      .map((ext) => ({
        id: ext.gameDomain || ext.name,
        name: ext.gameName || ext.name,
        extensionPath: undefined,
        imageURL: ext.image,
        requiredFiles: [],
        executable: undefined,
        contributed: isContributed(ext.author) ? ext.author : undefined,
        extension: ext,
      }))
      .filter((ext) => showHidden || !(discoveredGames[ext.id]?.hidden ?? false)),
  );

  Object.keys(discoveredGames).forEach((gameId) => {
    if (knownGames.find((game) => game.id === gameId) === undefined) {
      if (discoveredGames[gameId].extensionPath === undefined) {
        return;
      }
      if (profileGames.has(gameId)) {
        managedGameList.push(gameFromDiscovery(gameId, discoveredGames[gameId]));
      }
    }
  });

  // The detected section is fed by the detected-games response, which names the user's
  // store-installed games, and then by discovery. A response game is listable when the
  // endpoint returned an extension for it, or when Vortex already knows it because an
  // extension is installed (the endpoint returns no extension for the ones bundled with
  // Vortex). The nexus games list supplies the name plus the internal id the store's
  // actions know.
  const nexusGameByNexusIdMap = nexusGameByNexusId(nexusGames);
  const favourites = new Set(favouriteGames);
  const favouriteGameIds: string[] = [];
  const detectedStores: Record<string, string> = {};
  const listedIds = new Set<string>();
  const detectedGameList: GameTile[] = detectedGames
    .map<GameTile | undefined>((game) => {
      const nexusGame = nexusGameByNexusIdMap.get(game.gameId);
      if (nexusGame === undefined) {
        return undefined;
      }
      // profiles and actions know games by their internal id, which is usually the
      // nexus domain but not always, and is the installed one where games share a domain
      const domain = NexusGameDomain(nexusGame.domain_name);
      const internalId =
        detectedInternalId(knownGames, discoveredGames, domain) ??
        tierZeroCandidateId(game, detectedListOptions) ??
        convertGameIdReverse(knownGames, domain);
      if (profileGames.has(internalId)) {
        return undefined;
      }
      // an installed extension is the ground truth, whatever the endpoint returned
      if (!isListableDetectedGame(game, internalId, knownGames, detectedListOptions)) {
        return undefined;
      }
      // the same game can be reported more than once, e.g. by several stores
      if (listedIds.has(internalId)) {
        return undefined;
      }
      // keep the section's hide-a-game behaviour working; a search also shows hidden
      if (!showHidden && !currentFilterValue && (discoveredGames[internalId]?.hidden ?? false)) {
        return undefined;
      }
      listedIds.add(internalId);
      if (favourites.has(game.gameId)) {
        favouriteGameIds.push(internalId);
      }
      // discovery names the store only once the game's extension is installed, so
      // until then the tile takes it from the response
      const store = detectedStore(game);
      if (store !== undefined) {
        detectedStores[internalId] = store;
      }
      return {
        id: internalId,
        name: nexusGame.name,
        extensionPath: undefined,
        imageURL: game.imageUrl,
        requiredFiles: [],
        executable: undefined,
        // nothing registers the game: the response's extension is what Manage offers
        extension: knownGames.some((known) => known.id === internalId) ? undefined : game.extension,
      };
    })
    .filter((game): game is GameTile => game !== undefined);

  // Discovery adds the games the response can't name: ones on stores it doesn't cover
  // (Xbox, EA, Ubisoft), ones Nexus Mods doesn't list, such as an extension still in
  // development, and every game while logged out.
  detectedGameList.push(
    ...locallyDetectedGames(knownGames, discoveredGames, {
      addedGameIds: profileGames,
      includeHidden: showHidden || !!currentFilterValue,
      listedIds,
    }),
  );

  // AuraForge: an added game whose folder can't be found is listed apart, with why.
  const missingFolders = useMissingGameFolders(
    Object.fromEntries(managedGameList.map((game) => [game.id, discoveredGames[game.id]?.path])),
  );
  const missingReasons: Record<string, MissingReason> = { ...missingFolders };
  for (const game of unlocatedGameList) {
    missingReasons[game.id] = "location";
  }
  const unavailableGameList = [
    ...managedGameList.filter((game) => missingFolders[game.id] !== undefined),
    ...unlocatedGameList,
  ];
  const reachableGameList = managedGameList.filter((game) => missingFolders[game.id] === undefined);
  const filteredUnavailable = unavailableGameList
    .filter(applyGameFilter)
    .sort(sortBy("alphabetical"));
  const unavailableReasons = Object.fromEntries(
    filteredUnavailable.map((game) => {
      const gamePath = discoveredGames[game.id]?.path ?? "";
      const reason = missingReasons[game.id];
      return [
        game.id,
        reason === "location"
          ? t("No game folder set")
          : reason === "drive"
            ? t("Drive {{drive}} isn't connected", {
                replace: { drive: gamePath.split(/[\\/]/)[0] },
              })
            : t("Folder not found: {{path}}", { replace: { path: gamePath } }),
      ];
    }),
  );

  const filteredManaged = reachableGameList.filter(applyGameFilter).sort(sortBy(sortManaged));
  // The section owns its own sort control, so the input is only filtered here.
  const filteredDetected = detectedGameList.filter(applyGameFilter);
  const filteredSupported = supportedGameList
    .filter(matches(supportedFilterValue))
    .sort(sortBy(sortUnmanaged));

  const displayOptions = useDisplayOptionsAction({
    pickerLayout,
    showHidden,
    t,
    onReset: () => {
      onSetPickerLayout(DEFAULT_PICKER_LAYOUT);
      onSetSortManaged("alphabetical");
      onSetSortUnmanaged("popular");
      onSetShowHidden(false);
    },
    onSetPickerLayout,
    onToggleHidden: () => {
      onSetShowHidden(!showHidden);
    },
  });

  const toolbarActions: IToolbarAction[] = [displayOptions];

  // A quick scan reports through its callback rather than redux, so it's tracked here;
  // the deep search reports through session.discovery and is the only one cancellable.
  const scrollToSupported = () => {
    const container = scrollAreaRef.current;
    const section = supportedSectionRef.current;

    if (container && section) {
      container.scrollTop +=
        section.getBoundingClientRect().top - container.getBoundingClientRect().top;
    }
  };

  const openSupported = () => {
    setShowSupported(true);
    // once it's drawn, so there's somewhere to scroll to
    requestAnimationFrame(scrollToSupported);
  };

  return (
    <Page isFullWidth active={active} pageId={pageId} scrollable={false}>
      <PageHeader
        isFullWidth
        pictogramName="game"
        subtitle={t("Pick a game to manage its mods.")}
        title={t("Games")}
      >
        <div className="flex shrink-0 items-center gap-x-2">
          <Search
            placeholder={t("Search installed games...")}
            value={currentFilterValue}
            onChange={(value) => {
              setCurrentFilterValue(value);
            }}
          />

          <Toolbar>
            <ToolbarGroup actions={toolbarActions} />
          </Toolbar>
          <Button appearance="strong" brand="primary" leftIcon="add" onClick={openSupported}>
            {t("Add a game")}
          </Button>
        </div>
      </PageHeader>

      <PageScroll isFullWidth ref={scrollAreaRef}>
        <AddedGames
          count={getTabGameNumber(reachableGameList, filteredManaged)}
          filtering={!!currentFilterValue}
          games={filteredManaged}
          sortOrder={sortManaged}
          onBrowseGameLocation={onBrowseGameLocation}
          onRefreshGameInfo={onRefreshGameInfo}
          onSortChange={onSetSortManaged}
        />

        <UnavailableGames
          count={getTabGameNumber(unavailableGameList, filteredUnavailable)}
          games={filteredUnavailable}
          reasons={unavailableReasons}
          onBrowseGameLocation={onBrowseGameLocation}
          onRefreshGameInfo={onRefreshGameInfo}
        />

        <DetectedGames
          count={getTabGameNumber(detectedGameList, filteredDetected)}
          detectedStores={detectedStores}
          filtering={!!currentFilterValue}
          favourites={favouriteGameIds}
          games={filteredDetected}
          hasAddedGames={!!managedGameList.length}
          onBrowseGameLocation={onBrowseGameLocation}
          onBrowseSupported={openSupported}
          onRefreshGameInfo={onRefreshGameInfo}
        />

        {showSupported && (
          <SupportedGames
            count={getTabGameNumber(supportedGameList, filteredSupported, supportedFilterValue)}
            filterValue={supportedFilterValue}
            onFilterChange={setSupportedFilterValue}
            games={filteredSupported}
            ref={supportedSectionRef}
            sortOrder={sortUnmanaged}
            onBrowseGameLocation={onBrowseGameLocation}
            onPageChange={scrollToSupported}
            onRefreshGameInfo={onRefreshGameInfo}
            onSortChange={onSetSortUnmanaged}
          />
        )}
      </PageScroll>
    </Page>
  );
};

function mapStateToProps(state: IState): IConnectedProps {
  return {
    gameMode: activeGameId(state),
    discoveredGames: state.settings.gameMode.discovered,
    pickerLayout: state.settings.gameMode.pickerLayout || "list",
    profiles: state.persistent.profiles,
    knownGames: state.session.gameMode.known,
    extensions: state.session.extensions.available,
    extensionsInstalled: state.app.extensions ?? {},
    sortManaged: state.settings.gameMode.sortManaged ?? "alphabetical",
    sortUnmanaged: state.settings.gameMode.sortUnmanaged ?? "alphabetical",
    showHidden: state.session.gameMode.showHidden ?? false,
    detectedGames: state.session.gameMode.detectedGames ?? [],
    favouriteGames: state.session.gameMode.favouriteGames ?? [],
  };
}

function mapDispatchToProps(dispatch): IActionProps {
  return {
    onSetPickerLayout: (layout) => dispatch(setPickerLayout(layout)),
    onSetSortManaged: (sorting: string) => dispatch(setSortManaged(sorting)),
    onSetSortUnmanaged: (sorting: string) => dispatch(setSortUnmanaged(sorting)),
    onSetShowHidden: (show: boolean) => dispatch(setShowHiddenGames(show)),
  };
}

export default translate(["common"])(
  connect(mapStateToProps, mapDispatchToProps)(GamePicker),
) as ComponentClass<{}>;
