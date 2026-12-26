import * as path from "path";
import { pathToFileURL } from "url";

import { nativeImage } from "electron";
import type { TFunction } from "i18next";
import * as React from "react";

import { Button } from "@/ui/components/button/Button";
import { joinClasses } from "@/ui/utils/joinClasses";

import { ActionDropdown } from "../../../controls/api";
import { ComponentEx } from "../../../controls/ComponentEx";
import type { IActionDefinition } from "../../../types/IActionDefinition";
import type { IMod } from "../../../types/IState";
import * as fs from "../../../util/fs";
import getVortexPath from "../../../util/getVortexPath";
import { log } from "../../../util/log";
import { getSafe } from "../../../util/storeHelper";
import { MOD_TYPE as COLLECTION_TYPE } from "../../collections/constants";
import { getGame } from "../../gamemode_management/util/getGame";
import type { IProfile } from "../types/IProfile";
import type { IProfileFeature } from "../types/IProfileFeature";
import TransferIcon from "./TransferIcon";

export interface IProps {
  t: TFunction;
  active: boolean;
  available: boolean;
  profile: IProfile;
  features: IProfileFeature[];
  mods: { [modId: string]: IMod };
  highlightGameId: string;

  onActivate: (profileId: string) => void;
  onClone: (profileId: string) => void;
  onRemove: (profileId: string) => void;
  onStartEditing: (id: string) => void;
  onCreateShortcut: (profileId: string) => void;
  onSetHighlightGameId: (gameId: string) => void;
}

interface IComponentState {
  hasProfileImage: boolean;
  counter: number;
}

/**
 * presents profiles and allows creation of new ones
 *
 * @class ProfileView
 * @extends {React.Component<IConnectedProps, {}>}
 */
class ProfileItem extends ComponentEx<IProps, IComponentState> {
  private mUserData: string;
  private mMounted: boolean = false;
  constructor(props: IProps) {
    super(props);
    this.initState({
      hasProfileImage: false,
      counter: 0,
    });
    this.mUserData = getVortexPath("userData");
  }

  public componentDidMount() {
    if (this.props.profile === undefined) {
      this.setHasProfileImage(false);
    } else {
      try {
        fs.statAsync(this.imagePath)
          .then(() => this.setHasProfileImage(true))
          .catch(() => this.setHasProfileImage(false));
      } catch (err) {
        this.setHasProfileImage(false);
      }
    }
    this.mMounted = true;
  }

  public componentWillUnmount() {
    this.mMounted = false;
  }

  public render(): JSX.Element {
    const { t, active, available, features, highlightGameId, mods, profile } = this.props;
    const { counter, hasProfileImage } = this.state;

    const modState = getSafe(profile, ["modState"], {});

    const enabledMods = Object.keys(modState).reduce((prev: number, key: string): number => {
      const counts =
        modState[key]?.enabled && mods[key] !== undefined && mods[key].type !== COLLECTION_TYPE;
      return counts ? prev + 1 : prev;
    }, 0);

    const game = getGame(profile.gameId);

    let logo = "";

    try {
      logo =
        hasProfileImage || game === undefined
          ? this.imagePath
          : path.join(game.extensionPath, game.logo);
    } catch (err) {
      log("warn", "failed to identify profile logo path", {
        profile,
        hasProfileImage,
      });
    }

    const gameName =
      game?.name !== undefined
        ? game.name
            .split("\t")
            .map((part) => t(part))
            .join(" ")
        : t("Unknown game {{ gameId }}", {
            replace: { gameId: profile.gameId },
          });

    const actions = this.getActions();
    const dimmed =
      (highlightGameId !== undefined && highlightGameId !== profile.gameId) || !available;
    // AuraForge: one row per profile, as History and Games show theirs: its picture, its name and
    // what's in it, Switch to on the right, then Edit with the rest of its actions and transfer.
    return (
      <div
        className={joinClasses(["aura-profile-item flex items-center gap-4 px-4 py-3"], {
          "opacity-60": dimmed,
          "bg-primary-500/10": active && !dimmed,
        })}
        data-active={active ? "" : undefined}
        data-testid="profile-item"
      >
        <button
          aria-label={t("Change the profile's picture")}
          className={joinClasses([
            "h-14 w-24 shrink-0 overflow-hidden rounded-md border border-stroke-weak bg-cover bg-center",
          ])}
          style={{ backgroundImage: `url('${pathToFileURL(logo).href}?${counter}')` }}
          title={t("Change the profile's picture")}
          type="button"
          onClick={this.changeImage}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-neutral-strong" title={profile.id}>
              {profile.name}
            </span>
            {active && (
              <span className="rounded-full bg-primary-500/20 px-2 py-0.5 text-xs font-semibold text-primary-100">
                {t("Active")}
              </span>
            )}
            {!available && (
              <span className="rounded-full border border-stroke-weak px-2 py-0.5 text-xs text-neutral-subdued">
                {t("Game not found")}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 text-xs text-neutral-subdued">
            <span>{gameName}</span>
            <span>{t("{{count}} mods enabled", { count: enabledMods })}</span>
            {features.map(this.renderFeature)}
          </div>
        </div>

        <div className="aura-profile-actions flex shrink-0 items-center gap-2">
          {!active && available && (
            <Button data-testid="profile-switch" size="sm" onClick={this.activate}>
              {t("Switch to")}
            </Button>
          )}
          <ActionDropdown
            t={t}
            group="profile-actions"
            orientation="vertical"
            className="menubar"
            staticElements={actions}
            buttonType="both"
            instanceId={profile.id}
          />
          <TransferIcon
            t={t}
            disabled={!available}
            profile={profile}
            onSetHighlightGameId={this.props.onSetHighlightGameId}
          />
        </div>
      </div>
    );
  }

  private getActions(): IActionDefinition[] {
    const { t, active, available } = this.props;

    const res: IActionDefinition[] = [];
    if (available) {
      res.push({ icon: "edit", title: "Edit", action: this.startEditing });
      res.push({ icon: "clone", title: "Clone", action: this.cloneProfile });
    }
    if (available && process.platform === "win32") {
      res.push({
        icon: "savegame",
        title: "Add Shortcut",
        action: this.createShortcut,
      });
    }
    res.push({ icon: "remove", title: "Remove", action: this.removeProfile });
    return res;
  }

  private renderFeature = (feature: IProfileFeature): JSX.Element => {
    const { profile } = this.props;
    const value = getSafe(profile, ["features", feature.id], undefined);
    // AuraForge: a feature with nothing set, such as an empty description, isn't worth a label
    if (value === undefined || value === "") {
      return null;
    }
    return this.renderFeatureWithValue(feature, value);
  };

  private renderFeatureWithValue(feature: IProfileFeature, value: any): JSX.Element {
    const { t, profile } = this.props;
    const id = `icon-profilefeature-${profile.id}-${feature.id}`;
    return (
      <span key={id} title={t(feature.description)}>
        {`${t(feature.label, { ns: feature.namespace })}: ${this.renderFeatureValue(feature.type, value)}`}
      </span>
    );
  }

  private renderFeatureValue(type: string, value: any) {
    const { t } = this.props;
    if (type === "boolean") {
      return value === true ? t("yes") : t("no");
    } else {
      return (value ?? "").toString();
    }
  }

  private changeImage = () => {
    this.context.api
      .selectFile({
        filters: [{ name: "Image", extensions: ["jpg", "gif", "png"] }],
      })
      .then((file) => {
        if (file === undefined) {
          return;
        }
        const img = nativeImage.createFromPath(file);
        // TODO: could resize here to save some disc space
        fs.writeFileAsync(this.imagePath, img.toPNG())
          .then(() => {
            this.setHasProfileImage(true);
          })
          .catch((err) => {
            log("warn", "failed to get path for profile image", {
              profile: this.props.profile,
            });
          });
      });
  };

  private setHasProfileImage(hasImage: boolean) {
    if (this.mMounted) {
      this.nextState.hasProfileImage = hasImage;
      this.nextState.counter++;
    }
  }

  private get imagePath(): string {
    const { profile } = this.props;
    return path.join(this.mUserData, profile.gameId, "profiles", profile.id, "banner.png");
  }

  private cloneProfile = () => {
    const { onClone, profile } = this.props;
    onClone(profile.id);
  };

  private removeProfile = () => {
    const { onRemove, profile } = this.props;
    onRemove(profile.id);
  };

  private activate = () => {
    const { onActivate, profile } = this.props;
    onActivate(profile.id);
  };

  private startEditing = () => {
    const { onStartEditing, profile } = this.props;
    onStartEditing(profile.id);
  };

  private createShortcut = () => {
    const { onCreateShortcut, profile } = this.props;
    onCreateShortcut(profile.id);
  };
}

export default ProfileItem as React.ComponentClass<IProps>;
