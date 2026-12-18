// Reading and sorting rules in the grant editor: folders, verified senders, recipients, recent days, codes, Junk and Trash.
import { ArchiveIcon, FileIcon, FolderIcon, InboxIcon, type LucideIcon, SendIcon, ShieldAlertIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"
import { PatternInput } from "@/components/grant/pattern-input"
import { RuleField, Scope, type ShapeQuery, ToggleRule } from "@/components/grant/rule-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { saidOf } from "@/lib/api"
import type { Draft, Narrow, partsOf, Problems, SetDraft } from "@/lib/grant"
import type { MailboxShape } from "../../../../src/panel/types.ts"

const DAY_PICKS = [7, 30, 90, 365] as const

const ROLE_ICONS: Record<string, LucideIcon> = { inbox: InboxIcon, sent: SendIcon, drafts: FileIcon, archive: ArchiveIcon, trash: Trash2Icon, junk: ShieldAlertIcon }

function FolderPicker({ value, onChange, shape, problem }: { value: Narrow<string>; onChange: (next: Narrow<string>) => void; shape: ShapeQuery; problem?: string }) {
  const toggle = (id: string, on: boolean) => onChange({ only: true, list: on ? [...value.list, id] : value.list.filter((one) => one !== id) })
  if (shape.isPending && shape.fetchStatus !== "idle") {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading folders">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-2/3" />
      </div>
    )
  }
  const folders: MailboxShape["folders"] = shape.data?.folders ?? []
  // Folders kept in the grant that the mail server no longer lists: shown so they can be unpicked.
  const gone = value.list.filter((id) => !folders.some((folder) => folder.id === id))
  return (
    <div className="flex flex-col gap-2">
      {shape.isError || (!shape.data && shape.fetchStatus === "idle") ? (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Folders did not load</AlertTitle>
          <AlertDescription>{shape.isError ? saidOf(shape.error) : "The mail server is not reachable now."} The other rules still work.</AlertDescription>
        </Alert>
      ) : null}
      <div className="max-h-72 overflow-y-auto rounded-lg border p-1" role="group" aria-label="Folders it sees">
        {folders.map((folder) => {
          const Icon = (folder.role && ROLE_ICONS[folder.role]) || FolderIcon
          const id = `folder-${folder.id}`
          return (
            <label key={folder.id} htmlFor={id} className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm hover:bg-muted">
              <Checkbox id={id} checked={value.list.includes(folder.id)} onCheckedChange={(on) => toggle(folder.id, on === true)} />
              <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
              <span className="truncate">{folder.name}</span>
            </label>
          )
        })}
        {gone.map((id) => (
          <label key={id} htmlFor={`folder-${id}`} className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm text-muted-foreground hover:bg-muted">
            <Checkbox id={`folder-${id}`} checked onCheckedChange={() => toggle(id, false)} />
            <FolderIcon aria-hidden="true" className="size-4" />
            <span className="truncate">A folder the server does not list now</span>
          </label>
        ))}
        {folders.length === 0 && gone.length === 0 ? <p className="px-2.5 py-2 text-sm text-muted-foreground">No folders to pick.</p> : null}
      </div>
      {problem ? <FieldError>{problem}</FieldError> : null}
    </div>
  )
}

/**
 * A preset for one alias of this mailbox: mail written to it, sent as it. A convenience, not a separate inbox: the agent still
 * works in this mailbox, and a mail it reads names everyone it was written to. An agent inbox (Mailboxes) is the separate one.
 */
function AliasPreset({ addresses, set }: { addresses: string[]; set: SetDraft }) {
  if (addresses.length < 2) return null
  const pick = (address: string) => {
    set("to", { only: true, list: [address] })
    set("send.from", { only: true, list: [address] })
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-sm text-muted-foreground">Preset for one alias:</span>
        {addresses.map((address) => (
          <Button key={address} type="button" variant="ghost" size="xs" onClick={() => pick(address)}>
            {address}
          </Button>
        ))}
      </div>
      <FieldDescription>Shows mail written to that alias and sends as it. The agent still works inside this mailbox and sees who else each mail went to. For a separate inbox, make an agent inbox.</FieldDescription>
    </div>
  )
}

export function ViewRules({ draft, set, shape, problems, parts }: { draft: Draft; set: SetDraft; shape: ShapeQuery; problems: Problems; parts: ReturnType<typeof partsOf> }) {
  const narrowed = (key: "from" | "to", only: boolean) => set(key, { ...draft[key], only })
  return (
    <FieldSet>
      <FieldLegend>Mailbox scope</FieldLegend>
      <FieldDescription>Email must match all of these rules to be visible to the agent.</FieldDescription>
      <FieldGroup>
        <RuleField
          title="Folders"
          description="Select Trash or Junk explicitly to include them."
          problem={problems.folders}
          scope={<Scope label="Folders" only={draft.folders.only} onChange={(only) => set("folders", { ...draft.folders, only })} any="All but Trash and Junk" some="Only some" />}
        >
          {draft.folders.only ? <FolderPicker value={draft.folders} onChange={(folders) => set("folders", folders)} shape={shape} problem={problems.folders} /> : null}
        </RuleField>

        <RuleField
          title="Senders"
          description="Needs a DMARC pass: from your mail server where trusted, else checked by Mailvalet (DKIM and DMARC, Microsoft 365 and other servers) for mail up to 1 MiB. Unverified or larger mail stays hidden. Folder rules need no sender check."
          problem={problems.from}
          scope={<Scope label="Senders" only={draft.from.only} onChange={(only) => narrowed("from", only)} any="Anyone" some="Only these" />}
        >
          {draft.from.only ? (
            <PatternInput label="Senders" placeholder="name@bank.com or *@bank.com" value={draft.from.list} onChange={(list) => set("from", { only: true, list })} problem={problems.from} />
          ) : null}
        </RuleField>

        <RuleField
          title="Recipient addresses"
          description="Match any of these addresses in To or Cc."
          problem={problems.to}
          scope={<Scope label="Recipient addresses" only={draft.to.only} onChange={(only) => narrowed("to", only)} any="Any address" some="Only these" />}
        >
          {draft.to.only ? (
            <PatternInput label="Recipient addresses" placeholder="shop@me.com or *@me.com" value={draft.to.list} onChange={(list) => set("to", { only: true, list })} problem={problems.to} />
          ) : null}
          <AliasPreset addresses={shape.data?.addresses ?? []} set={set} />
        </RuleField>

        <RuleField
          title="Message age"
          description="Older mail stays out of sight."
          problem={problems.days}
          scope={<Scope label="Age" only={draft.days.only} onChange={(only) => set("days", { ...draft.days, only })} any="Any age" some="Only recent" />}
        >
          {draft.days.only ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm">The last</span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={3650}
                  className="w-24"
                  aria-label="Days"
                  aria-invalid={problems.days ? true : undefined}
                  value={draft.days.count}
                  onChange={(event) => set("days", { only: true, count: event.target.value })}
                />
                <span className="text-sm">days</span>
                <div className="flex gap-1">
                  {DAY_PICKS.map((days) => (
                    <Button key={days} type="button" variant="ghost" size="xs" onClick={() => set("days", { only: true, count: String(days) })}>
                      {days}
                    </Button>
                  ))}
                </div>
              </div>
              {problems.days ? <FieldError>{problems.days}</FieldError> : null}
            </div>
          ) : null}
        </RuleField>

        {parts.codes ? (
          <ToggleRule
            id="rule-codes"
            title="Sign-in codes and password resets"
            description="Hidden from reading by default. Turn on only if this agent must sign in to sites for you."
            checked={draft.codes}
            onChange={(on) => set("codes", on)}
          />
        ) : null}
        {parts.trash ? (
          <ToggleRule id="rule-junk" title="May move mail to Junk" description="Allow this agent to mark email as spam." checked={draft.junk} onChange={(on) => set("junk", on)} />
        ) : null}
        {parts.trash ? (
          <ToggleRule id="rule-trash" title="May move mail to Trash" description="Allow this agent to move email to the trash folder." checked={draft.trash} onChange={(on) => set("trash", on)} />
        ) : null}
      </FieldGroup>
    </FieldSet>
  )
}
