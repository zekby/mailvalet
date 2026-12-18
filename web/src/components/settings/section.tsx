// One part of Settings: its name and what it covers on the left, its rows in one box on the right (stacked on a phone).
import { cn } from "cn"
import { useId } from "react"
import { Item, ItemGroup, ItemMedia } from "@/components/ui/item"

export function SettingsSection({ title, description, children }: { title: string; description: React.ReactNode; children: React.ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="grid gap-x-12 gap-y-4 border-t py-7 sm:py-9 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <div className="flex flex-col gap-1.5">
        <h2 id={id} className="text-[0.9375rem] font-semibold tracking-tight">{title}</h2>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  )
}

export function SettingsRows({ danger = false, children }: { danger?: boolean; children: React.ReactNode }) {
  return (
    <ItemGroup className={cn("gap-0 self-start overflow-hidden rounded-xl border bg-card", danger && "border-destructive/30")}>
      {children}
    </ItemGroup>
  )
}

/** A row of a box. When narrow it wraps, so an action drops under its words. */
export function SettingsRow({ className, ...props }: React.ComponentProps<typeof Item>) {
  return <Item role="listitem" className={cn("min-h-17 gap-x-4 gap-y-3 rounded-none border-0 border-t border-border px-4 py-4 first:border-t-0 sm:px-5", className)} {...props} />
}

/** The square a row's icon or brand mark sits in. */
export function SettingsMark({ children }: { children: React.ReactNode }) {
  return (
    <ItemMedia aria-hidden="true" className="size-9 rounded-lg bg-muted [&_svg]:size-4.5">
      {children}
    </ItemMedia>
  )
}
