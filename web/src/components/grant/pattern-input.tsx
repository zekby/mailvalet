// A list of addresses or `*@domain` patterns: typed, checked one by one with the Worker's own schema, shown as removable chips.
import { PlusIcon, XIcon } from "lucide-react"
import { useId, useState } from "react"
import { RULES } from "../../../../src/grants/rules.ts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"

/** One pattern as RULES reads it (trimmed, lower case, an address or *@domain). */
const PATTERN = RULES.shape.from.unwrap().element

/** Several pasted at once: split on commas, semicolons and spaces. */
const SPLIT = /[\s,;]+/

export function PatternInput(props: {
  value: string[]
  onChange: (next: string[]) => void
  label: string
  placeholder: string
  /** A problem with the whole list, from the editor. */
  problem?: string
}) {
  const [typed, setTyped] = useState("")
  const [wrong, setWrong] = useState<string | null>(null)
  const errorId = useId()

  const add = () => {
    const parts = typed.split(SPLIT).filter(Boolean)
    if (parts.length === 0) return
    const next = [...props.value]
    for (const part of parts) {
      const checked = PATTERN.safeParse(part)
      if (!checked.success) {
        setWrong(`${part}: ${checked.error.issues[0]?.message ?? "This is not an address."}`)
        setTyped(parts.slice(parts.indexOf(part)).join(", "))
        props.onChange(next)
        return
      }
      if (!next.includes(checked.data)) next.push(checked.data)
    }
    props.onChange(next)
    setTyped("")
    setWrong(null)
  }

  const problem = wrong ?? props.problem
  return (
    <div className="flex flex-col gap-2">
      <InputGroup>
        <InputGroupInput
          value={typed}
          placeholder={props.placeholder}
          aria-label={props.label}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          inputMode="email"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setTyped(event.target.value)
            setWrong(null)
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault()
              add()
            }
            if (event.key === "Backspace" && typed === "" && props.value.length > 0) props.onChange(props.value.slice(0, -1))
          }}
          onBlur={() => typed.trim() && add()}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="xs" onClick={add} disabled={!typed.trim()}>
            <PlusIcon data-icon="inline-start" />
            Add
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {problem ? <FieldError id={errorId}>{problem}</FieldError> : null}
      {props.value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${props.label}: ${props.value.length}`}>
          {props.value.map((pattern) => (
            <li key={pattern}>
              <Badge variant="secondary" className="h-7 gap-1 pr-0.5 pl-2.5 font-mono text-xs">
                {pattern}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="rounded-full"
                  aria-label={`Remove ${pattern}`}
                  onClick={() => props.onChange(props.value.filter((one) => one !== pattern))}
                >
                  <XIcon />
                </Button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
