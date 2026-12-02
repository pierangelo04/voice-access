import type { JevState, ScreenContext, UserProfile } from "./types.js";

/**
 * State builder: transcript + accessibility tree -> Jev state.
 *
 * The state is compact text only: what can be clicked, which app is focused,
 * the last 5 action names, and the user profile. No audio, no screenshots,
 * no passwords, no message contents.
 */

export interface StateBuilderInput {
  transcript: string;
  screen?: Partial<ScreenContext>;
  /** Action names only (e.g. "opened WhatsApp"), never contents. */
  history?: string[];
  profile?: Partial<UserProfile>;
}

const DEFAULT_PROFILE: UserProfile = {
  language: "it",
  confirmation_style: "high_risk_only",
};

/** Keep the state small: Jev stays fast and cheap on a few hundred tokens. */
const MAX_VISIBLE_ACTIONS = 20;
const MAX_HISTORY_ACTIONS = 5;

export function buildState(input: StateBuilderInput): JevState {
  const profile: UserProfile = { ...DEFAULT_PROFILE, ...input.profile };
  return {
    transcript: input.transcript,
    app: input.screen?.app ?? null,
    screen: input.screen?.screen ?? null,
    focused_element: input.screen?.focused_element ?? null,
    visible_actions: (input.screen?.visible_actions ?? []).slice(
      0,
      MAX_VISIBLE_ACTIONS,
    ),
    last_actions: (input.history ?? []).slice(-MAX_HISTORY_ACTIONS),
    language: profile.language,
    confirmation_style: profile.confirmation_style,
  };
}
