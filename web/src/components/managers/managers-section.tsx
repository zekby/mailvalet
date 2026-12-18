// Managers: AI apps that work on this panel over MCP, each with a key made here and shown once. A section of Settings.
import { KeyRoundIcon, PlusIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { CopyBlock, CopyField, LoadError } from "@/components/bits"
import { Menu } from "@/components/list-bits"
import { RemoveManager } from "@/components/managers/remove-manager"
import { SettingsMark, SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useManagers, useNewManager } from "@/lib/queries"
import { DAY_SECONDS, nowSeconds, relative, when } from "@/lib/time"
import { NAME_MAX } from "../../../../src/auth/agent-keys.ts"
import type { ManagerRow, May, NewManager } from "../../../../src/panel/types.ts"

type Permission = May | "keys"
const MAY_COPY: Record<Permission, { label: string; says: string }> = {
  look: { label: "Read only", says: "View agents, permissions, pending requests and activity." },
  manage: { label: "Manage access", says: "It can change existing agents and grant them access up to Ask first. It can pause agents and remove access. It cannot issue keys." },
  keys: { label: "Manage access and issue keys", says: "It can also create agents and replace their keys. Those keys can read your mail and sign-in codes. Issued keys keep working after you remove this manager." },
}
const MAYS = Object.keys(MAY_COPY) as Permission[]

const ENDS = [
  { value: "0", label: "Until you remove it" },
  { value: "1", label: "For 1 day" },
  { value: "7", label: "For 7 days" },
  { value: "30", label: "For 30 days" },
  { value: "90", label: "For 90 days" },
] as const
type End = (typeof ENDS)[number]["value"]

/** A client config with the manager's key in it: the shape most MCP clients read. */
const configOf = (mcpUrl: string, key: string): string => JSON.stringify({ mcpServers: { "mailvalet-manage": { url: mcpUrl, headers: { Authorization: `Bearer ${key}` } } } }, null, 2)

function aboutOf(row: ManagerRow): string {
  const ends = row.expiresAt === null ? null : row.expiresAt <= nowSeconds() ? "ended" : `ends ${when(row.expiresAt)}`
  const used = row.lastCallAt === null ? "never used" : `used ${relative(row.lastCallAt)}`
  return [MAY_COPY[row.agentKeys ? "keys" : row.may].label, used, ends].filter(Boolean).join(" · ")
}

export function ManagersSection() {
  const managers = useManagers()
  const [adding, setAdding] = useState(false)
  return (
    <SettingsSection title="Managers" description="Agents that manage your other agents through MCP. Only you approve outgoing email, turn on auto-send or resume a pause.">
      {managers.isPending ? (
        <Skeleton className="h-17 w-full rounded-xl" />
      ) : managers.isError ? (
        <LoadError error={managers.error} retry={() => managers.refetch()} />
      ) : (
        <SettingsRows>
          {managers.data.rows.map((row) => (
            <SettingsRow key={row.id}>
              <SettingsMark>
                <ShieldCheckIcon />
              </SettingsMark>
              <ItemContent className="min-w-0">
                <ItemTitle className="wrap-anywhere">{row.name}</ItemTitle>
                <ItemDescription className="line-clamp-none">{aboutOf(row)}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <RemoveManager row={row} />
              </ItemActions>
            </SettingsRow>
          ))}
          <SettingsRow className="min-h-0 bg-muted/40 py-3 sm:py-3">
            {managers.data.rows.length === 0 ? (
              <ItemContent>
                <ItemDescription>No managers yet.</ItemDescription>
              </ItemContent>
            ) : null}
            <Button size="sm" variant="outline" disabled={managers.data.rows.length >= managers.data.max} onClick={() => setAdding(true)}>
              <PlusIcon data-icon="inline-start" />
              Add a manager
            </Button>
          </SettingsRow>
        </SettingsRows>
      )}
      {managers.data ? <AddManager open={adding} onOpenChange={setAdding} mcpUrl={managers.data.mcpUrl} /> : null}
    </SettingsSection>
  )
}

function AddManager({ open, onOpenChange, mcpUrl }: { open: boolean; onOpenChange: (open: boolean) => void; mcpUrl: string }) {
  const [made, setMade] = useState<(NewManager & { name: string }) | null>(null)
  const close = (next: boolean) => {
    onOpenChange(next)
    if (!next) setMade(null)
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
        {made ? (
          <>
            <DialogHeader>
              <DialogTitle>The key for {made.name}</DialogTitle>
              <DialogDescription>Copy this key now. It’s shown once. To replace it, remove this manager and add it again.</DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 flex-col gap-4">
              <CopyField value={made.key} label="key" secret />
              <CopyBlock text={configOf(mcpUrl, made.key)} label="config" />
              <Alert>
                <TriangleAlertIcon />
                <AlertTitle>Keep it away from mail</AlertTitle>
                <AlertDescription>Give this key to an app that does not read your mail in the same chat. Mail from strangers can carry instructions aimed at an AI.</AlertDescription>
              </Alert>
            </div>
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add a manager</DialogTitle>
              <DialogDescription>It gets its own key and its own MCP address, apart from the ones your agents use.</DialogDescription>
            </DialogHeader>
            <MakeManager onMade={setMade} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function MakeManager({ onMade }: { onMade: (made: NewManager & { name: string }) => void }) {
  const [name, setName] = useState("")
  const [may, setMay] = useState<Permission>("look")
  const [end, setEnd] = useState<End>("0")
  const create = useNewManager()
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const expiresAt = end === "0" ? null : nowSeconds() + Number(end) * DAY_SECONDS
        create.mutate({ name: name.trim(), may: may === "keys" ? "manage" : may, agentKeys: may === "keys", expiresAt }, { onSuccess: (made) => onMade({ ...made, name: name.trim() }) })
      }}
    >
      <FieldGroup>
        <Field data-invalid={create.isError || undefined}>
          <FieldLabel htmlFor="manager-name">Name</FieldLabel>
          <Input id="manager-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Orchestrator" maxLength={NAME_MAX} required autoComplete="off" />
          {create.isError ? <FieldError>{saidOf(create.error)}</FieldError> : null}
        </Field>
        <FieldSet>
          <FieldLegend>What it may do</FieldLegend>
          <RadioGroup value={may} onValueChange={(next) => setMay(next as Permission)} className="gap-2">
            {MAYS.map((one) => (
              <FieldLabel key={one} htmlFor={`manager-may-${one}`}>
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldTitle>{MAY_COPY[one].label}</FieldTitle>
                    <FieldDescription>{MAY_COPY[one].says}</FieldDescription>
                  </FieldContent>
                  <RadioGroupItem value={one} id={`manager-may-${one}`} />
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
        </FieldSet>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldTitle>How long its key works</FieldTitle>
          </FieldContent>
          <Menu label="How long its key works" picks={ENDS} value={end} onChange={setEnd} />
        </Field>
        <DialogFooter>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            {create.isPending ? <Spinner data-icon="inline-start" /> : <KeyRoundIcon data-icon="inline-start" />}
            Make the key
          </Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}
