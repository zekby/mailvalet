// Shared level picker and rule-row controls used by the grant editor's reading and sending sections.
import { UndoIcon } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { type Choice, CHOICES, LEVEL_COPY } from "@/lib/levels"
import type { useShape } from "@/lib/queries"

export type ShapeQuery = ReturnType<typeof useShape>

export function SaveButtons(props: { changed: boolean; valid: boolean; removing: boolean; pending: boolean; reset: () => void; onSave: () => void; review?: boolean }) {
  return (
    <div className="flex items-center justify-end gap-2">
      {props.changed ? (
        <Button type="button" variant="ghost" onClick={props.reset} disabled={props.pending}>
          <UndoIcon data-icon="inline-start" />
          Reset
        </Button>
      ) : (
        <span className="mr-auto text-sm text-muted-foreground">No changes</span>
      )}
      <Button
        type="button"
        className="grow"
        onClick={props.onSave}
        variant={props.removing ? "destructive" : "default"}
        disabled={!props.changed || !props.valid || props.pending}
      >
        {props.pending ? <Spinner data-icon="inline-start" /> : null}
        {props.review ? "Review access" : props.removing ? "Revoke access" : "Save access"}
      </Button>
    </div>
  )
}

export function LevelPicker({ value, saved, onChange }: { value: Choice; saved: Choice; onChange: (level: Choice) => void }) {
  return (
    <RadioGroup aria-label="Mailbox access level" value={value} onValueChange={(next) => onChange(next as Choice)} className="gap-0 rounded-2xl border bg-card">
      {CHOICES.map((choice) => {
        const copy = LEVEL_COPY[choice]
        const id = `level-${choice}`
        return (
          <label key={choice} htmlFor={id} className={cn(
            "relative grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-2 text-sm min-[440px]:py-3 not-last:border-b first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/60 sm:gap-4 sm:px-5 sm:py-4",
            choice === value && "z-1 rounded-xl bg-accent outline-2 -outline-offset-1 outline-primary hover:bg-accent"
          )}>
            <copy.icon aria-hidden="true" className={cn("size-5 text-muted-foreground", choice === value && "text-primary")} />
            <span>
              <span className={cn("flex flex-wrap items-center gap-x-2 font-[600] sm:text-[0.9375rem]", choice === value && "text-primary")}>
                {copy.title}
                {" "}{choice === saved && <span className="text-xs font-normal text-muted-foreground">Current</span>}
              </span>
              <span className="mt-0.5 block text-[0.8125rem] leading-snug text-muted-foreground sm:text-sm">{copy.says}</span>
            </span>
            <RadioGroupItem value={choice} id={id} aria-label={copy.title + (choice === saved ? ", current" : "") + ". " + copy.says} className="size-4.5 border-muted-foreground/70" />
          </label>
        )
      })}
    </RadioGroup>
  )
}

/** "Anyone" or "Only these": the switch in front of every list rule. */
export function Scope({ only, onChange, any, some, label }: { only: boolean; onChange: (only: boolean) => void; any: string; some: string; label: string }) {
  return (
    <ToggleGroup
      variant="choice"
      size="sm"
      spacing={0}
      aria-label={label}
      value={[only ? "some" : "any"]}
      onValueChange={(next: string[]) => next[0] && onChange(next[0] === "some")}
    >
      <ToggleGroupItem value="any">{any}</ToggleGroupItem>
      <ToggleGroupItem value="some">{some}</ToggleGroupItem>
    </ToggleGroup>
  )
}

export function RuleField(props: { title: string; description: ReactNode; scope: ReactNode; problem?: string; children?: ReactNode }) {
  return (
    <Field data-invalid={props.problem ? true : undefined}>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <FieldContent>
          <FieldTitle>{props.title}</FieldTitle>
          <FieldDescription>{props.description}</FieldDescription>
        </FieldContent>
        <div className="shrink-0">{props.scope}</div>
      </div>
      {props.children}
    </Field>
  )
}

export function ToggleRule(props: { id: string; title: string; description: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Field orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor={props.id}>{props.title}</FieldLabel>
        <FieldDescription>{props.description}</FieldDescription>
      </FieldContent>
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onChange} />
    </Field>
  )
}
