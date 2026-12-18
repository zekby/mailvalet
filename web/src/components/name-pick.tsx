// Picks one agent by name or one mailbox by address. The Worker searches while the person types, so it works with any number
// of them.
import { BotIcon, InboxIcon } from "lucide-react"
import { useState } from "react"
import { AgentFace } from "@/components/face"
import { Button } from "@/components/ui/button"
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, ComboboxTrigger } from "@/components/ui/combobox"
import type { NameKind } from "@/lib/api"
import { useNames } from "@/lib/queries"
import { useDebounced } from "@/lib/use-debounced"
import type { Named } from "../../../src/panel/types.ts"

const SEARCH_WAIT_MS = 250

const COPY = {
  agents: { icon: BotIcon, search: "Search agents by name", gone: "A removed agent" },
  mailboxes: { icon: InboxIcon, search: "Search mailboxes by address", gone: "A removed mailbox" },
} as const

type Props = {
  kind: NameKind
  /** What the picker is for. The button says it when it has no `every`. */
  label: string
  /** The id that is chosen now. With `every`, none chosen means every one. */
  value?: string
  onChange: (id: string | undefined) => void
  /** The choice that takes the chosen one back: "Every agent". Without it the picker only picks. */
  every?: string
  /** An agent whose mailboxes are left out of the list. */
  without?: string
  variant?: "outline" | "default"
}

export function NamePick({ kind, label, value, onChange, every, without, variant = "outline" }: Props) {
  const copy = COPY[kind]
  const [typed, setTyped] = useState("")
  const q = useDebounced(typed.trim(), SEARCH_WAIT_MS)
  const found = useNames(kind, { q: q || undefined, without })
  // The name of the chosen one, which may not be among the first few found.
  const known = useNames(kind, { id: value }, value !== undefined)
  const none: Named | null = every ? { id: "", name: every } : null
  const chosen: Named | null = value === undefined ? none : { id: value, name: known.data ? (known.data[0]?.name ?? copy.gone) : "" }
  const items = [...(none && q === "" ? [none] : []), ...(found.data ?? [])]
  return (
    <Combobox
      items={items}
      filter={null}
      value={chosen}
      onValueChange={(next) => onChange(next?.id || undefined)}
      itemToStringLabel={(one: Named) => one.name}
      isItemEqualToValue={(one: Named, other: Named) => one.id === other.id}
      inputValue={typed}
      onInputValueChange={setTyped}
    >
      <ComboboxTrigger render={<Button variant={variant} className={variant === "default" ? "h-11 w-full" : "max-w-full min-w-0 justify-between gap-2 font-normal"} />} aria-label={value ? label + ", " + chosen?.name : label}>
        <copy.icon data-icon="inline-start" />
        <span className="truncate">{value === undefined ? (every ?? label) : chosen?.name}</span>
      </ComboboxTrigger>
      <ComboboxContent className="min-w-64 max-w-[calc(100vw-2rem)]">
        <ComboboxInput showTrigger={false} placeholder={copy.search} aria-label={copy.search} />
        <ComboboxEmpty>{found.isPending ? "Searching" : "No matches found."}</ComboboxEmpty>
        <ComboboxList>
          {(one: Named) => (
            <ComboboxItem key={one.id} value={one}>
              {kind === "agents" && one.id ? <AgentFace name={one.name} size="sm" /> : null}
              <span className="truncate">{one.name}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
