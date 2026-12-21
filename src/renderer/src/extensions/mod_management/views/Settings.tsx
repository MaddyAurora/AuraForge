import { getErrorCode, VortexGameId } from "@vortex/shared";
import * as React from "react";
import {
  Alert,
  Button as BSButton,
  ControlLabel,
  FormControl,
  FormGroup,
  HelpBlock,
  InputGroup,
  Panel,
} from "react-bootstrap";
import type * as Redux from "redux";
import type { ThunkDispatch } from "redux-thunk";

import { ComponentEx, connect, translate } from "../../../controls/ComponentEx";
import EmptyPlaceholder from "../../../controls/EmptyPlaceholder";
import More from "../../../controls/More";
import Spinner from "../../../controls/Spinner";
import Toggle from "../../../controls/Toggle";
import type { InstallPathMode, IState } from "../../../types/IState";
import { TemporaryError, UserCanceled } from "../../../util/CustomErrors";
import { showError } from "../../../util/message";
import { getSafe } from "../../../util/storeHelper";
import { currentGame, currentGameDiscovery } from "../../gamemode_management/selectors";
import type { IDiscoveryResult } from "../../gamemode_management/types/IDiscoveryResult";
import type { IGameStored } from "../../gamemode_management/types/IGameStored";
import { FolderSetting } from "../../history_management/FolderSetting";
import { setDeploymentNecessary } from "../actions/deployment";
import { setActivator, setInstallPathMode } from "../actions/settings";
import getText from "../texts";
import type { IDeploymentMethod } from "../types/IDeploymentMethod";
import { getSupportedActivators } from "../util/deploymentMethods";
import { NoDeployment } from "../util/exceptions";

interface IBaseProps {
  activators: IDeploymentMethod[];
}

interface IConnectedProps {
  game: IGameStored;
  discovery: IDiscoveryResult;
  gameMode: string;
  installPath: string;
  currentActivator: string;
  installPathMode: InstallPathMode;
  suggestInstallPathDirectory: string;
  useModernLayout: boolean;
}

interface IActionProps {
  onSetActivator: (gameMode: string, id: string) => void;
  onShowError: (
    message: string,
    details: string | Error | any,
    allowReport?: boolean,
    isBBCode?: boolean,
  ) => void;
  onSetInstallPathMode: (installPathMode: InstallPathMode) => void;
}

interface IComponentState {
  supportedActivators: IDeploymentMethod[];
  currentActivator: string;
  changingActivator: boolean;
}

type IProps = IBaseProps & IActionProps & IConnectedProps;

/** The modern layout's descriptions for the built-in methods; others keep their own. */
const modernActivatorDescriptions: Record<string, string> = {
  hardlink_activator: "Uses hard links to deploy mod files to the game directory.",
  symlink_activator: "Uses symlinks to deploy mod files to the game directory.",
  symlink_activator_elevated:
    "Uses symlinks to deploy mod files to the game directory. This runs as administrator " +
    "and asks for your permission every time you apply changes.",
  move_activator: "Moves mod files into the game directory to deploy them.",
};

class Settings extends ComponentEx<IProps, IComponentState> {
  constructor(props: IProps) {
    super(props);
    this.initState({
      supportedActivators: [],
      currentActivator: props.currentActivator,
      changingActivator: false,
    });
  }

  public componentDidMount() {
    const activators = this.supportedActivators();
    this.nextState.supportedActivators = activators;
    if (activators.find((act) => act.id === this.state.currentActivator) === undefined) {
      // Configured activator isn't supported anymore, update selection.
      // Some games such as Skyrim may have no supported activators at all,
      //  in which case we set the current activator to undefined.
      this.nextState.currentActivator = activators.length > 0 ? activators[0].id : undefined;
    }
  }

  public componentDidUpdate(prevProps: IProps, prevState: IComponentState) {
    if (
      this.props.gameMode !== prevProps.gameMode ||
      this.props.installPath !== prevProps.installPath
    ) {
      this.nextState.supportedActivators = this.supportedActivators();
      this.nextState.currentActivator = this.props.currentActivator;
    }
  }

  public render(): JSX.Element {
    const { t, discovery, game, installPathMode, suggestInstallPathDirectory } = this.props;
    const { currentActivator, supportedActivators } = this.state;

    const panels: React.ReactNode[] = [
      <Panel key="defaults">
        <Panel.Body>
          <ControlLabel>{t("Defaults")}</ControlLabel>

          <Toggle checked={installPathMode === "suggested"} onToggle={this.toggleInstallPathMode}>
            {t("Automatically use suggested path for staging folder")}

            <More id="staging_path_mode" name="Staging Path Mode">
              {t(
                "Usually, when you first manage a game, the staging folder is initially set to be in " +
                  '"c:\\Users\\<username>\\AppData\\Roaming\\Vortex\\<game>" because that\'s ' +
                  "guaranteed to exist and have the necessary file permissions set up.\n\n" +
                  "If you enable this option, it will instead put the staging folder on the same drive " +
                  "as the primary mod folder of each game, in <drive>:\\{{suggestionPattern}}\\<game id>.\n" +
                  "This should usually work fine for most users and ensures deployment is possible.",
                {
                  replace: {
                    suggestionPattern: suggestInstallPathDirectory,
                  },
                },
              )}
            </More>
          </Toggle>
        </Panel.Body>
      </Panel>,
    ];

    if (game !== undefined && discovery?.path !== undefined) {
      let gameName = getSafe(discovery, ["name"], getSafe(game, ["name"], undefined));
      if (gameName !== undefined) {
        gameName = gameName
          .split("\t")
          .map((part) => t(part))
          .join(" ");
      }

      panels.push(
        <Panel key="staging">
          <Panel.Body>
            {this.renderPathCtrl(
              t("Mod Staging Folder ({{name}})", {
                replace: { name: gameName },
              }),
            )}
          </Panel.Body>
        </Panel>,
        <Panel key="deployment">
          <Panel.Body>
            <ControlLabel>
              {this.props.useModernLayout ? t("Deployment method") : t("Deployment Method")}

              <More id="more-deploy" name={t("Deployment")}>
                {getText(this.props.useModernLayout ? "deploymentmethod" : "deployment", t)}
              </More>
            </ControlLabel>

            {this.renderActivators(supportedActivators, currentActivator)}
          </Panel.Body>
        </Panel>,
      );
    } else if (!this.props.useModernLayout) {
      panels.push(
        <EmptyPlaceholder
          icon="settings"
          subtext={t("Most settings here can be configured for each game individually.")}
          text={t("This screen will have more options once you start managing a game.")}
        />,
      );
    }

    return (
      // Prevent default submit event for the form as it will
      //  cause Vortex to refresh (same thing as pressing F5).
      <form onSubmit={this.submitEvt}>
        {...panels.reduce<React.ReactNode[]>((prev, panel, idx) => {
          if (idx > 0) {
            prev.push(<hr />);
          }
          prev.push(panel);
          return prev;
        }, [])}
      </form>
    );
  }

  private submitEvt = (evt) => {
    evt.preventDefault();
  };

  private toggleInstallPathMode = () => {
    const { installPathMode, onSetInstallPathMode } = this.props;
    onSetInstallPathMode(installPathMode === "userData" ? "suggested" : "userData");
  };

  /**
   * return only those activators that are supported based on the current state
   *
   * @param {*} state
   * @returns {IDeploymentMethod[]}
   */
  private supportedActivators(): IDeploymentMethod[] {
    return getSupportedActivators(this.context.api.store.getState());
  }

  private purgeActivation(): Promise<void> {
    const { currentActivator } = this.props;
    const { supportedActivators } = this.state;

    // can't purge if there is no deployment method but there shouldn't be
    // anything _to_ purge
    if (
      supportedActivators === undefined ||
      supportedActivators.length === 0 ||
      currentActivator === undefined
    ) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      this.context.api.events.emit("purge-mods", true, (err) =>
        err !== null ? reject(err) : resolve(),
      );
    });
  }

  private querySwitch(newActivatorId: string): Promise<void> {
    const { activators } = this.props;
    const activator = activators.find((iter) => iter.id === newActivatorId);
    if (activator === undefined || activator.onSelected === undefined) {
      return Promise.resolve();
    }

    return Promise.resolve(activator.onSelected(this.context.api));
  }

  private applyActivator = () => {
    const { gameMode, onSetActivator, onShowError } = this.props;
    const { currentActivator } = this.state;

    this.nextState.changingActivator = true;
    this.querySwitch(currentActivator)
      .then(() => this.purgeActivation())
      .catch((err) => {
        if (!(err instanceof NoDeployment)) {
          throw err;
        }
        return this.context.api
          .showDialog(
            "error",
            "Purge not possible",
            {
              text:
                "Previous deployment couldn't be cleaned up because the deployment method is no " +
                "longer available (maybe you removed the corresponding extension?). " +
                "If you continue now you may get orphaned files that Vortex can no longer clean up " +
                "for you.\n",
            },
            [{ label: "Cancel" }, { label: "Continue" }],
          )
          .then((result) =>
            result.action === "Cancel" ? Promise.reject(new UserCanceled()) : Promise.resolve(),
          );
      })
      .then(() => {
        onSetActivator(gameMode, currentActivator);
      })
      .finally(() => {
        this.nextState.changingActivator = false;
      })
      .then(() => {
        this.context.api.store.dispatch(setDeploymentNecessary(gameMode, true));
      })
      .catch((err) => {
        if (err instanceof UserCanceled) {
          return;
        }
        if (err instanceof TemporaryError) {
          onShowError("Failed to purge previous deployment, please try again", err, false);
          return;
        }
        const errCode = getErrorCode(err);
        if (errCode === null && (err as { errno?: number }).errno !== undefined) {
          // unresolved windows error code
          onShowError(
            "Failed to purge previous deployment",
            {
              error: err,
              ErrorCode: (err as { errno?: number }).errno,
            },
            true,
          );
        } else {
          onShowError(
            "Failed to purge previous deployment",
            err,
            !["ENOTFOUND", "ENOENT"].includes(errCode),
          );
        }
      });
  };

  private renderPathCtrl(label: string): JSX.Element {
    const { t, gameMode } = this.props;

    return (
      <FormGroup id="install-path-form">
        <ControlLabel>
          {label}

          <More id="more-paths" name={t("Mod Staging Folder")}>
            {getText("modspath", t)}
          </More>
        </ControlLabel>

        <FolderSetting gameId={VortexGameId(gameMode)} kind="staging" />
      </FormGroup>
    );
  }

  private renderActivators(activators: IDeploymentMethod[], currentActivator: string): JSX.Element {
    const { t } = this.props;
    const { changingActivator } = this.state;

    let content: JSX.Element;
    let activatorIdx: number = -1;

    const changed = currentActivator !== this.props.currentActivator;

    if (activators !== undefined && activators.length > 0) {
      if (currentActivator !== undefined) {
        activatorIdx = activators.findIndex((activator) => activator.id === currentActivator);
      }

      content = (
        <div>
          <FormControl
            componentClass="select"
            value={currentActivator}
            onChange={this.selectActivator}
          >
            {activators.map(this.renderActivatorOption)}
          </FormControl>
        </div>
      );
    } else {
      content = (
        <ControlLabel>
          <Alert bsStyle="danger">
            <h4 style={{ marginBottom: 0 }}>{t("No deployment method available.")}</h4>

            <p style={{ marginTop: 0 }}>{t("See notification for more information.")}</p>
          </Alert>
        </ControlLabel>
      );
    }

    return (
      <FormGroup validationState={activators !== undefined ? undefined : "error"}>
        <InputGroup>
          {content}

          <InputGroup.Button>
            <BSButton disabled={!changed || changingActivator} onClick={this.applyActivator}>
              {changingActivator ? <Spinner /> : t("Apply")}
            </BSButton>
          </InputGroup.Button>
        </InputGroup>

        {activatorIdx !== -1 ? (
          <HelpBlock>
            {t(
              (this.props.useModernLayout &&
                modernActivatorDescriptions[activators[activatorIdx].id]) ||
                activators[activatorIdx].description,
            )}

            <More id="more-activator-detail" name={activators[activatorIdx].name}>
              {activators[activatorIdx].detailedDescription(t)}
            </More>
          </HelpBlock>
        ) : null}
      </FormGroup>
    );
  }

  private renderActivatorOption = (activator: IDeploymentMethod): JSX.Element => {
    const { t } = this.props;
    return (
      <option key={activator.id} value={activator.id}>
        {t(activator.name)}
      </option>
    );
  };

  private selectActivator = (evt) => {
    const target: HTMLSelectElement = evt.target as HTMLSelectElement;
    this.nextState.currentActivator = target.value;
  };
}

function mapStateToProps(state: IState): IConnectedProps {
  const discovery = currentGameDiscovery(state);
  const game = currentGame(state);

  const gameMode = getSafe(discovery, ["id"], getSafe(game, ["id"], undefined));

  return {
    discovery,
    game,
    gameMode,
    installPath: state.settings.mods.installPath[gameMode],
    currentActivator: getSafe(state, ["settings", "mods", "activator", gameMode], undefined),
    installPathMode: state.settings.mods.installPathMode,
    suggestInstallPathDirectory: state.settings.mods.suggestInstallPathDirectory,
    useModernLayout: state.settings.window.useModernLayout,
  };
}

function mapDispatchToProps(dispatch: ThunkDispatch<any, null, Redux.Action>): IActionProps {
  return {
    onSetActivator: (gameMode: string, id: string): void => {
      dispatch(setActivator(gameMode, id));
    },
    onSetInstallPathMode: (installPathMode: InstallPathMode) => {
      dispatch(setInstallPathMode(installPathMode));
    },
    onShowError: (
      message: string,
      details: string | Error,
      allowReport?: boolean,
      isBBCode?: boolean,
    ): void => {
      showError(dispatch, message, details, { allowReport, isBBCode });
    },
  };
}

export default translate(["common"])(
  connect(mapStateToProps, mapDispatchToProps)(Settings),
) as React.ComponentClass<IBaseProps>;
