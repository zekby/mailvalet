// Sending rules and grant expiry in the grant editor: recipients, reply-only, From addresses, daily cap, outreach share and end time.
import { EndPicker } from "@/components/grant/end-picker"
import { PatternInput } from "@/components/grant/pattern-input"
import { RuleField, Scope, type ShapeQuery, ToggleRule } from "@/components/grant/rule-fields"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { saidOf } from "@/lib/api"
import type { Draft, Problems, SetDraft } from "@/lib/grant"
import { DAY_SECONDS, nowSeconds } from "@/lib/time"
import type { PanelState } from "../../../../src/panel/types.ts"

const DEFAULT_END_DAYS = 7

export function SendRules({ draft, set, shape, problems, state, asks }: { draft: Draft; set: SetDraft; shape: ShapeQuery; problems: Problems; state: PanelState; asks: boolean }) {
  const addresses = shape.data?.addresses ?? []
  const gone = draft.send.from.list.filter((one) => !addresses.includes(one))
  const toggleFrom = (address: string, on: boolean) =>
    set("send.from", { only: true, list: on ? [...draft.send.from.list, address] : draft.send.from.list.filter((one) => one !== address) })
  return (
    <FieldSet>
      <FieldLegend>Sending</FieldLegend>
      <FieldDescription>
        {asks
          ? `Review each draft in Approvals. Requests expire after ${state.limits.askDays} days.${state.noticesByMail ? " Email notifications are on." : ""}`
          : "The agent can send its own drafts. Mailvalet checks these rules before each send."}
      </FieldDescription>
      <FieldGroup>
        <RuleField
          title="Allowed recipients"
          description="Every recipient must match. Use *@example.com for a whole domain."
          problem={problems["send.to"]}
          scope={<Scope label="Allowed recipients" only={draft.send.to.only} onChange={(only) => set("send.to", { ...draft.send.to, only })} any="Anyone" some="Only these" />}
        >
          {draft.send.to.only ? (
            <PatternInput label="Allowed recipients" placeholder="friend@mail.com or *@work.com" value={draft.send.to.list} onChange={(list) => set("send.to", { only: true, list })} problem={problems["send.to"]} />
          ) : null}
        </RuleField>

        <ToggleRule
          id="rule-reply-only"
          title="Replies only"
          description="Only reply to participants in a message the agent can read. Recipient limits still apply."
          checked={draft.send.replyOnly}
          onChange={(on) => set("send.replyOnly", on)}
        />

        <RuleField
          title="Sends as"
          description="Choose which addresses can appear in the From field."
          problem={problems["send.from"]}
          scope={<Scope label="Sends as" only={draft.send.from.only} onChange={(only) => set("send.from", { ...draft.send.from, only })} any="Any of them" some="Only some" />}
        >
          {draft.send.from.only ? (
            <div className="flex flex-col gap-2">
              {shape.isPending && shape.fetchStatus !== "idle" ? <Skeleton className="h-8 w-full" /> : null}
              <div className="rounded-lg border p-1" role="group" aria-label="Addresses it sends as">
                {[...addresses, ...gone].map((address) => {
                  const id = `send-from-${address}`
                  return (
                    <label key={address} htmlFor={id} className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm hover:bg-muted">
                      <Checkbox id={id} checked={draft.send.from.list.includes(address)} onCheckedChange={(on) => toggleFrom(address, on === true)} />
                      <span className="truncate font-mono text-[0.8125rem]">{address}</span>
                      {gone.includes(address) ? <span className="text-xs text-muted-foreground">(not on the server now)</span> : null}
                    </label>
                  )
                })}
                {addresses.length === 0 && gone.length === 0 ? (
                  <p className="px-2.5 py-2 text-sm text-muted-foreground">{shape.isError ? saidOf(shape.error) : "No addresses to pick."}</p>
                ) : null}
              </div>
              {problems["send.from"] ? <FieldError>{problems["send.from"]}</FieldError> : null}
            </div>
          ) : null}
        </RuleField>

        <RuleField
          title="Sending limit"
          description={`Up to ${state.limits.sendsPerDay} emails per 24 hours by default.`}
          problem={problems["send.perDay"]}
          scope={<Scope label="Sending limit" only={draft.send.perDay.only} onChange={(only) => set("send.perDay", { ...draft.send.perDay, only })} any={`${state.limits.sendsPerDay}`} some="My own" />}
        >
          {draft.send.perDay.only ? (
            <Amount label="Sending limit" unit="emails in 24 hours" placeholder={String(state.limits.sendsPerDay)} value={draft.send.perDay.count} problem={problems["send.perDay"]} onChange={(count) => set("send.perDay", { only: true, count })} />
          ) : null}
        </RuleField>

        <RuleField
          title="Outreach limit"
          description="How many people this agent may write to who are not in an email it answers. The mailbox's own outreach limits, under Mailboxes, count all its agents."
          problem={problems["send.outreachPerDay"]}
          scope={<Scope label="Outreach limit" only={draft.send.outreachPerDay.only} onChange={(only) => set("send.outreachPerDay", { ...draft.send.outreachPerDay, only })} any="Mailbox's" some="Lower" />}
        >
          {draft.send.outreachPerDay.only ? (
            <Amount label="Outreach limit" unit="people in 24 hours" placeholder="10" value={draft.send.outreachPerDay.count} problem={problems["send.outreachPerDay"]} onChange={(count) => set("send.outreachPerDay", { only: true, count })} />
          ) : null}
        </RuleField>
      </FieldGroup>
    </FieldSet>
  )
}

function Amount({ label, unit, placeholder, value, problem, onChange }: { label: string; unit: string; placeholder: string; value: string; problem: string | undefined; onChange: (count: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input type="number" inputMode="numeric" min={1} max={500} className="w-24" aria-label={label} aria-invalid={problem ? true : undefined} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
        <span className="text-sm">{unit}</span>
      </div>
      {problem ? <FieldError>{problem}</FieldError> : null}
    </div>
  )
}

export function Ending({ draft, set, problem }: { draft: Draft; set: SetDraft; problem?: string }) {
  const ends = draft.expiresAt !== null
  return (
    <FieldSet>
      <FieldLegend>Expiration</FieldLegend>
      <Field data-invalid={problem ? true : undefined}>
        <ToggleGroup
          variant="choice"
          size="sm"
          spacing={0}
          aria-label="Expiration"
          value={[ends ? "ends" : "keep"]}
          onValueChange={(next: string[]) => {
            if (next[0] === "keep") set("expiresAt", null)
            if (next[0] === "ends" && !ends) set("expiresAt", nowSeconds() + DEFAULT_END_DAYS * DAY_SECONDS)
          }}
        >
          <ToggleGroupItem value="keep">Until revoked</ToggleGroupItem>
          <ToggleGroupItem value="ends">Set date and time</ToggleGroupItem>
        </ToggleGroup>
        {draft.expiresAt !== null ? <EndPicker value={draft.expiresAt} onChange={(at) => set("expiresAt", at)} invalid={problem !== undefined} /> : null}
        <FieldDescription>Access ends automatically at the selected time.</FieldDescription>
        {problem ? <FieldError>{problem}</FieldError> : null}
      </Field>
    </FieldSet>
  )
}
