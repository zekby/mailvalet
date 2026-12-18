// The pieces every long list of the panel has: a search box, filters with their counts, an order, and the way to other pages.
import { SearchIcon, SlidersHorizontalIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "cn"
import { count } from "@/lib/numbers"

export function SearchBox({ value, onChange, label, className }: { value: string; onChange: (text: string) => void; label: string; className?: string }) {
  return (
    <InputGroup className={className ?? "min-w-0 flex-1 sm:max-w-96"}>
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={label} aria-label={label} />
    </InputGroup>
  )
}

export function FilterButton({ open, toggle, active }: { open: boolean; toggle: () => void; active: number }) {
  return (
    <Button variant="outline" onClick={toggle} aria-controls="filters" aria-expanded={open}>
      <SlidersHorizontalIcon /> Filters {active ? <span className="text-primary">({active})</span> : null}
    </Button>
  )
}

export type Option<Value extends string> = { value: Value; label: string }

/** One choice of a few, each with how many rows it holds. */
export function Chips<Value extends string>({ label, picks, counts, value, onChange }: { label: string; picks: readonly Option<Value>[]; counts: Record<Value, number>; value: Value; onChange: (value: Value) => void }) {
  const long = picks.length > 4
  return (
    <>
      {long && <div className="sm:hidden">
        <Menu label={label} picks={picks.map((one) => ({ ...one, label: one.label + " · " + count(counts[one.value]) }))} value={value} onChange={onChange} />
      </div>}
      <div role="group" aria-label={label} className={cn("flex w-full flex-wrap items-end gap-x-4 border-b sm:gap-x-6", long && "max-sm:hidden")}>
        {picks.map((one) => (
          <button type="button" key={one.value} aria-pressed={one.value === value} onClick={() => onChange(one.value)}
            className="group -mb-px flex min-h-11 items-center gap-1.5 border-b-2 border-transparent py-2 text-[0.8125rem] font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-primary sm:text-sm">
            {one.label}
            <span className={cn("rounded-md bg-muted px-1.5 text-xs leading-5 font-medium tabular-nums group-aria-pressed:bg-accent", one.value !== value && "max-sm:sr-only")}>
              {count(counts[one.value])}
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

/** One choice of a few, as a menu: an order, a tool. */
export function Menu<Value extends string>({ label, picks, value, onChange }: { label: string; picks: readonly Option<Value>[]; value: Value; onChange: (value: Value) => void }) {
  return (
    <Select
      items={[...picks]}
      value={value}
      onValueChange={(next) => {
        const picked = picks.find((one) => one.value === next)
        if (picked) onChange(picked.value)
      }}
    >
      <SelectTrigger aria-label={label} size="sm" className="max-w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {picks.map((one) => (
            <SelectItem key={one.value} value={one.value}>
              {one.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/** "26 to 50 of 3,410" and the buttons to the pages beside this one. `shown`: the rows on this page. */
export function Pager({ page, size, shown, total, toPage }: { page: number; size: number; shown: number; total: number; toPage: (page: number) => void }) {
  if (total <= size) return null
  const first = (page - 1) * size + 1
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      <span className="tabular-nums">
        {count(first)} to {count(first + shown - 1)} of {count(total)}
      </span>
      {total > size ? (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => toPage(page - 1)}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={first + shown > total} onClick={() => toPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  )
}
