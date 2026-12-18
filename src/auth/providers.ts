// The accounts a person may sign in with besides a mailed code. Plain data: the panel app imports the type (src/panel/types.ts).

export const PROVIDERS = ["google", "github"] as const;
export type Provider = (typeof PROVIDERS)[number];
