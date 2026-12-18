// One choice of a radio group on a domain's page: how its mail comes in, or how it goes out. A card with an icon, what it is, what
// it costs or needs, and whether the domain uses it now.
import type { LucideIcon } from "lucide-react"
import { cn } from "cn"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { RadioGroupItem } from "@/components/ui/radio-group"

export type Tag = { text: string; free?: boolean }

type Props = { group: string; value: string; icon: LucideIcon; title: string; says: string; tags?: readonly Tag[]; inUse: boolean; compact?: boolean }

export function OptionCard({ group, value, icon: Icon, title, says, tags, inUse, compact }: Props) {
  const id = `${group}-${value}`
  return (
    <FieldLabel
      htmlFor={id}
      className="rounded-2xl! bg-card has-data-checked:border-primary has-data-checked:bg-primary/5 has-data-checked:ring-1 has-data-checked:ring-primary"
    >
      <Field orientation="horizontal" className={cn("gap-3 p-3.5!", compact ? "items-center py-3!" : "items-start")}>
        <span className={cn("grid shrink-0 place-items-center bg-paper text-primary", compact ? "size-8 rounded-[10px]" : "size-9 rounded-[11px]")}>
          <Icon className="size-4.5" />
        </span>
        <FieldContent>
          <FieldTitle className="flex-wrap">
            {title}
            {inUse ? <span className="rounded-md bg-secondary px-1.5 text-[0.6875rem] leading-5 font-semibold text-primary">In use</span> : null}
          </FieldTitle>
          <FieldDescription className="text-[0.8125rem]">{says}</FieldDescription>
          {tags?.length ? (
            <span className="mt-1.5 flex flex-wrap gap-1.25">
              {tags.map((tag) => (
                <span
                  key={tag.text}
                  className={cn(
                    "inline-flex h-5 items-center rounded-md bg-muted px-1.75 text-[0.6875rem] font-semibold whitespace-nowrap text-muted-foreground",
                    tag.free && "bg-success/12 text-success"
                  )}
                >
                  {tag.text}
                </span>
              ))}
            </span>
          ) : null}
        </FieldContent>
        <RadioGroupItem value={value} id={id} className={compact ? "" : "mt-0.5"} />
      </Field>
    </FieldLabel>
  )
}
