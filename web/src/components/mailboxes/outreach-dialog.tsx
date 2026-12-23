// A mailbox's limits on outreach: the dialog that sets them for every agent that sends from it, and what its row says of them.
import { useState } from "react"
import { PatternInput } from "@/components/grant/pattern-input"
import { ToggleRule } from "@/components/grant/rule-fields"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useSetOutreach } from "@/lib/controls-queries"
import { OUTREACH, OUTREACH_KEEP_DAYS } from "../../../../src/grants/outreach.ts"
import type { Outreach } from "../../../../src/panel/types.ts"

type Limit = Exclude<keyof Outreach, "known">
type Row = { limit: Limit; title: string; says?: string; unit: string; min: number; max: number }

const ROWS: readonly Row[] = [
  { limit: "perDay", title: "New people in 24 hours", unit: "people", min: 1, max: 500 },
  { limit: "perHour", title: "New people in one hour", unit: "people", min: 1, max: 500 },
  { limit: "perMail", title: "New people on one email", says: "To, Cc and Bcc together", unit: "people", min: 1, max: 50 },
  { limit: "addressDays", title: "Same person again after", says: "Unless the agent answers their email", unit: "days", min: 1, max: OUTREACH_KEEP_DAYS },
  { limit: "domainDays", title: "Same company again after", says: "By domain. Gmail, Outlook and other public providers don’t count", unit: "days", min: 1, max: OUTREACH_KEEP_DAYS },
  { limit: "links", title: "Links in one email", unit: "links", min: 0, max: 50 },
]

/** What turning the limits on fills in: a pace a new sender's address can bear. */
const START: Outreach = { perDay: 20, perHour: 5, perMail: 3, addressDays: 7, domainDays: 1, links: 2 }

type Typed = Record<Limit, string>
const typedOf = (limits: Outreach): Typed => Object.fromEntries(ROWS.map(({ limit }) => [limit, limits[limit]?.toString() ?? ""])) as Typed
const isSet = (limits: Outreach | null): boolean => limits !== null && ROWS.some(({ limit }) => limits[limit] !== undefined)

/** What a mailbox's row says of its limits; null when it has none. */
export const outreachSaid = (limits: Outreach | null): string | null => (limits === null ? "Save its outreach limits again" : isSet(limits) ? "Outreach limited" : null)

export function OutreachDialog({ id, address, limits, onOpenChange }: { id: string; address: string; limits: Outreach | null; onOpenChange: (open: boolean) => void }) {
  const [on, setOn] = useState(limits === null || isSet(limits))
  const [typed, setTyped] = useState(() => typedOf(limits !== null && isSet(limits) ? limits : START))
  const [known, setKnown] = useState(limits?.known ?? [])
  const save = useSetOutreach()

  const asked = Object.fromEntries([...ROWS.flatMap(({ limit }) => (typed[limit].trim() === "" ? [] : [[limit, Number(typed[limit])]])), ...(known.length > 0 ? [["known", known]] : [])])
  const checked = OUTREACH.safeParse(on ? asked : {})
  const wrong = new Set(checked.error?.issues.map((issue) => issue.path[0]))
  const none = on && ROWS.every(({ limit }) => typed[limit].trim() === "")
  const submit = () =>
    checked.success &&
    save.mutate(
      { id, limits: checked.data },
      {
        onSuccess: () => {
          toast.add({ type: "success", title: on ? "Outreach limits saved" : "Outreach limits off", description: address })
          onOpenChange(false)
        },
        onError: (error) => toast.add({ type: "error", title: "Not saved", description: saidOf(error) }),
      },
    )

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">Outreach limits for {address}</DialogTitle>
          <DialogDescription>Outreach is email to people who are not in a received email it answers. All agents of this mailbox share these limits. Answers never count.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <ToggleRule id="outreach-on" title="Limit outreach" description="Mailvalet checks each send, also after you approve it." checked={on} onChange={setOn} />
          {on ? (
            <>
              <div className="divide-y rounded-xl border">
                {ROWS.map((row) => (
                  <Field key={row.limit} data-invalid={wrong.has(row.limit) ? true : undefined} className="gap-1 px-3.5 py-2.5">
                    <label className="flex items-center justify-between gap-4" htmlFor={`outreach-${row.limit}`}>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{row.title}</span>
                        {row.says ? <span className="block text-[0.8125rem] leading-snug text-muted-foreground">{row.says}</span> : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-sm">
                        <Input
                          id={`outreach-${row.limit}`}
                          type="number"
                          inputMode="numeric"
                          min={row.min}
                          max={row.max}
                          className="w-20 text-right tabular-nums"
                          placeholder="Any"
                          aria-invalid={wrong.has(row.limit) ? true : undefined}
                          value={typed[row.limit]}
                          onChange={(event) => setTyped({ ...typed, [row.limit]: event.target.value })}
                        />
                        <span className="w-12 text-muted-foreground">{row.unit}</span>
                      </span>
                    </label>
                    {wrong.has(row.limit) ? <FieldError>{`A whole number from ${row.min} to ${row.max}, or empty for no limit.`}</FieldError> : null}
                  </Field>
                ))}
              </div>
              {none ? <FieldError>Set at least one limit, or turn this off.</FieldError> : <FieldDescription>Leave a field empty for no limit.</FieldDescription>}
              <Field>
                <FieldTitle>People you know</FieldTitle>
                <FieldDescription>Email to them is never outreach.</FieldDescription>
                <PatternInput label="People you know" placeholder="friend@mail.com or *@work.com" value={known} onChange={setKnown} problem={wrong.has("known") ? "At most 50." : undefined} />
              </Field>
            </>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={save.isPending || !checked.success || none} onClick={submit}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : null}
              Save
            </Button>
          </DialogFooter>
        </FieldGroup>
      </DialogContent>
    </Dialog>
  )
}
