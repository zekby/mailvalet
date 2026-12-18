// When a grant ends: a few common lengths, or a day and time the person picks.
import { addDays, format, set, startOfDay } from "date-fns"
import { CalendarIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { dateOf, secondsOf } from "@/lib/time"
import type { Seconds } from "../../../../src/panel/types.ts"

const LENGTHS = [
  { days: 1, label: "1 day" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
] as const

const DEFAULT_TIME = "18:00"

export function EndPicker({ value, onChange, invalid }: { value: Seconds; onChange: (next: Seconds) => void; invalid?: boolean }) {
  const [open, setOpen] = useState(false)
  const date = dateOf(value)
  const time = format(date, "HH:mm")

  const withTime = (day: Date, hhmm: string): Seconds => {
    const [hours, minutes] = hhmm.split(":").map(Number)
    return secondsOf(set(day, { hours: hours ?? 0, minutes: minutes ?? 0, seconds: 0, milliseconds: 0 }))
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {LENGTHS.map((length) => (
          <Button key={length.days} variant="outline" size="sm" onClick={() => onChange(secondsOf(addDays(new Date(), length.days)))}>
            {length.label} from now
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button variant="outline" className="min-w-44 justify-start" aria-invalid={invalid || undefined} />}>
            <CalendarIcon data-icon="inline-start" />
            {format(date, "EEE, MMM d, yyyy")}
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              selected={date}
              defaultMonth={date}
              disabled={{ before: startOfDay(new Date()) }}
              onSelect={(day) => {
                if (!day) return
                onChange(withTime(day, time || DEFAULT_TIME))
                setOpen(false)
              }}
            />
          </PopoverContent>
        </Popover>
        <Input
          type="time"
          aria-label="End time"
          className="w-32"
          value={time}
          aria-invalid={invalid || undefined}
          onChange={(event) => event.target.value && onChange(withTime(date, event.target.value))}
        />
      </div>
    </div>
  )
}
