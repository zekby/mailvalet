import type { LucideIcon } from "lucide-react"
import { BanIcon, EyeIcon, HandIcon, KeyRoundIcon, PenLineIcon, SendIcon } from "lucide-react"
import { LEVEL_NAMES } from "../../../src/grants/level-names.ts"
import type { Level } from "../../../src/panel/types.ts"

export type Choice = Level | "none"

export type LevelCopy = { label: string; title: string; says: string; icon: LucideIcon }

// Keyed by every Level and nothing else (checked below), in the order a person reads them: from no access to the most.
export const LEVEL_COPY = {
  none: { label: "No access", title: "No access", says: "This mailbox stays private.", icon: BanIcon },
  codes: { label: LEVEL_NAMES.codes, title: "Codes and verification links", says: "Sign-in details only, no message body.", icon: KeyRoundIcon },
  read: { label: LEVEL_NAMES.read, title: "Read", says: "Read email. Codes are off by default.", icon: EyeIcon },
  draft: { label: LEVEL_NAMES.draft, title: "Draft", says: "Read, organize and draft. No sending.", icon: PenLineIcon },
  ask: { label: LEVEL_NAMES.ask, title: "Send with approval", says: "You review every draft before it’s sent.", icon: HandIcon },
  full: { label: LEVEL_NAMES.full, title: "Send without approval", says: "Send automatically within your limits.", icon: SendIcon },
} as const satisfies Record<Choice, LevelCopy>

/** Typed from Level, not imported from src/grants/rules.ts: that module builds the zod schema, which only the editor needs. */
export const CHOICES = Object.keys(LEVEL_COPY) as Choice[]
