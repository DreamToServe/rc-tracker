// Where the team's tasks live. Can be changed on the sign-in screen under "Advanced".
export const DEFAULT_DATA_REPO = 'DreamToServe/rc-tracker-data';

// How often to check GitHub for teammates' changes while the tab is visible.
export const POLL_MS = 45_000;

// Used until the data repo's config.json loads (or if it's missing).
export const FALLBACK_CONFIG = {
  project: {
    badge: '',
    subtitle: '',
    title: 'Weekly Team Tracker',
    summaryHeading: 'MONDAY TEAM CHECK-IN',
    footer: 'Weekly Team Execution Tracker',
  },
  team: [],
};
