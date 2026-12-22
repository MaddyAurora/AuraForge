export interface IDeployOptions {
  manual?: boolean;
  isCollectionPostprocessCall?: boolean;
  /** the deploy-mods callback receives a failed deployment's error */
  failOnError?: boolean;
  /** Deploy without looking for problems first: for getting out of a bad state, never into one. */
  skipProblemCheck?: boolean;
  /** Started by a change to the mods rather than asked for. */
  automatic?: boolean;
  /** Skip this deploy instead of asking when it has problems: it rejects with DeployBlocked. */
  skipIfBlocked?: boolean;
  /** Show what it will do and wait for a yes, also with no problems. For a deploy by hand. */
  review?: boolean;
}
