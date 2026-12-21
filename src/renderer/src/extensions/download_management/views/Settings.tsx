import { VortexGameId } from "@vortex/shared";
import * as React from "react";
import { Button as BSButton, ControlLabel, FormControl, FormGroup } from "react-bootstrap";
import type * as Redux from "redux";
import type { ThunkDispatch } from "redux-thunk";

import { ComponentEx, connect, translate } from "../../../controls/ComponentEx";
import FormInput from "../../../controls/FormInput";
import Image from "../../../controls/Image";
import More from "../../../controls/More";
import Toggle from "../../../controls/Toggle";
import type { IState } from "../../../types/IState";
import * as selectors from "../../../util/selectors";
import { getSafe } from "../../../util/storeHelper";
import { Campaign, nexusModsURL, Section, Content } from "../../../util/util";
import { FolderSetting } from "../../history_management/FolderSetting";
import getTextMod from "../../mod_management/texts";
import { PREMIUM_PATH } from "../../nexus_integration/constants";
import {
  setCopyOnIFF,
  setMaxBandwidth,
  setMaxDownloads,
  setCollectionConcurrency,
} from "../actions/settings";
import getText from "../texts";

const MB = 1024 * 1024;

interface IConnectedProps {
  parallelDownloads: number;
  isPremium: boolean;
  gameId: VortexGameId | undefined;
  copyOnIFF: boolean;
  maxBandwidth: number;
  collectionsInstallWhileDownloading: boolean;
}

interface IActionProps {
  onSetMaxDownloads: (value: number) => void;
  onSetCopyOnIFF: (enabled: boolean) => void;
  onSetMaxBandwidth: (bps: number) => void;
  onSetCollectionConcurrency: (enabled: boolean) => void;
}

type IProps = IActionProps & IConnectedProps;

class Settings extends ComponentEx<IProps, {}> {
  public render(): JSX.Element {
    const { t, copyOnIFF, gameId, isPremium, maxBandwidth, parallelDownloads } = this.props;
    const electricBoltIconPath = "assets/icons/electric-bolt.svg";

    return (
      // Supressing default form submission event.
      <form onSubmit={this.submitEvt}>
        <FormGroup>
          <div id="download-path-form">
            <ControlLabel>
              {t("Downloads Folder")}
              <More id="more-paths" name={t("Downloads Folder")}>
                {getTextMod("downloadspath", t)}
              </More>
            </ControlLabel>
            <FolderSetting gameId={gameId} kind="downloads" />
          </div>
        </FormGroup>
        <FormGroup>
          <ControlLabel>
            {t("Download Threads") + ": " + parallelDownloads.toString()}
            <More id="more-download-threads" name={t("Download Threads")}>
              {getText("download-threads", t)}
            </More>
          </ControlLabel>
          <div style={{ display: "flex" }}>
            <FormControl
              type="range"
              value={parallelDownloads}
              min={1}
              max={10}
              onChange={this.onChangeParallelDownloads}
              disabled={!isPremium}
            />
            {!isPremium ? (
              <BSButton id="get-premium-button" onClick={this.goBuyPremium}>
                <Image srcs={[electricBoltIconPath]} />
                {t("Unlock max download speeds")}
              </BSButton>
            ) : null}
          </div>
          <div>
            {!isPremium ? (
              <p>
                {t(
                  "Regular users are restricted to 1 download thread - " +
                    "Go Premium for up to 10 download threads!",
                )}
              </p>
            ) : null}
          </div>
        </FormGroup>
        <FormGroup id="download-bandwidth-limit">
          <ControlLabel>{t("Limit Bandwidth")}</ControlLabel>
          <div style={{ display: "flex", alignItems: "center" }}>
            <FormInput
              value={maxBandwidth > 0 ? (maxBandwidth / MB).toString() : ""}
              placeholder={t("Unlimited")}
              onChange={this.changeMaxBandwidth}
              type="number"
              min={0}
            />
            MB/s
          </div>
        </FormGroup>
        <FormGroup>
          <Toggle
            checked={this.props.collectionsInstallWhileDownloading}
            onToggle={this.toggleCollectionInstallConcurrency}
          >
            {t("Install mods during collection downloads")}
          </Toggle>
          <Toggle checked={copyOnIFF} onToggle={this.toggleCopyOnIFF}>
            {t('Copy files when using "Install From File"')}
          </Toggle>
        </FormGroup>
      </form>
    );
  }

  private changeMaxBandwidth = (input: string) => {
    if (input.length === 0) {
      this.props.onSetMaxBandwidth(0);
    } else {
      this.props.onSetMaxBandwidth(parseFloat(input) * MB);
    }
  };

  private toggleCopyOnIFF = (newValue: boolean) => {
    this.props.onSetCopyOnIFF(newValue);
  };

  private toggleCollectionInstallConcurrency = (newValue: boolean) => {
    this.props.onSetCollectionConcurrency(newValue);
  };

  private submitEvt = (evt) => {
    evt.preventDefault();
  };

  private goBuyPremium = () => {
    window.api.shell.openUrl(
      nexusModsURL(PREMIUM_PATH, {
        section: Section.Users,
        campaign: Campaign.BuyPremium,
        content: Content.SettingsDownloadAd,
      }),
    );
  };

  private onChangeParallelDownloads = (evt) => {
    const { onSetMaxDownloads } = this.props;
    onSetMaxDownloads(evt.currentTarget.value);
  };
}

function mapStateToProps(state: IState): IConnectedProps {
  const isPremium = getSafe(state, ["persistent", "nexus", "userInfo", "isPremium"], false);
  const gameId = selectors.activeGameId(state);
  return {
    gameId: gameId === undefined ? undefined : VortexGameId(gameId),
    parallelDownloads: isPremium ? state.settings.downloads.maxParallelDownloads : 1,
    // TODO: this breaks encapsulation
    isPremium,
    copyOnIFF: state.settings.downloads.copyOnIFF,
    maxBandwidth: state.settings.downloads.maxBandwidth,
    collectionsInstallWhileDownloading: state.settings.downloads.collectionsInstallWhileDownloading,
  };
}

function mapDispatchToProps(dispatch: ThunkDispatch<any, null, Redux.Action>): IActionProps {
  return {
    onSetMaxDownloads: (value: number) => dispatch(setMaxDownloads(value)),
    onSetCopyOnIFF: (enabled: boolean) => dispatch(setCopyOnIFF(enabled)),
    onSetMaxBandwidth: (bps: number) => dispatch(setMaxBandwidth(bps)),
    onSetCollectionConcurrency: (enabled: boolean) => dispatch(setCollectionConcurrency(enabled)),
  };
}

export default translate(["common"])(
  connect(mapStateToProps, mapDispatchToProps)(Settings),
) as React.ComponentClass<{}>;
