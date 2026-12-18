// Small pieces more than one view uses.
import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { cn } from "cn"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { type Choice, LEVEL_COPY } from "@/lib/levels"

const COPIED_MS = 1500

export function LiveDot({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full bg-success", className)} />
}

export function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false)
  const copy = (text: string) => {
    if (!navigator.clipboard) {
      toast.add({ type: "error", title: "Select the text and copy it manually." })
      return
    }
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), COPIED_MS)
      },
      () => toast.add({ type: "error", title: "Could not copy. Select the text and copy it yourself." })
    )
  }
  return [copied, copy]
}

/** A read-only value with a copy button: the MCP address, a new key. */
export function CopyField({ value, label, secret }: { value: string; label: string; secret?: boolean }) {
  const [copied, copy] = useCopy()
  return (
    <InputGroup>
      <InputGroupInput
        readOnly
        value={value}
        aria-label={label}
        className={cn("font-mono text-[0.8125rem]", secret && "tracking-tight")}
        onFocus={(event) => event.currentTarget.select()}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" onClick={() => copy(value)} aria-label={`Copy ${label}`}>
          {copied ? <CheckIcon /> : <CopyIcon />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

/** A block of text to paste somewhere, with a copy button. */
export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, copy] = useCopy()
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border bg-card px-3.5 py-3 pr-12 font-mono text-[0.8125rem] leading-5">{text}</pre>
      <Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" onClick={() => copy(text)} aria-label={`Copy ${label}`}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </div>
  )
}

export function LevelBadge({ level, className, amount }: { level: Choice; className?: string; amount?: number }) {
  const copy = LEVEL_COPY[level]
  const variant = level === "none" ? "outline" : level === "full" ? "default" : "secondary"
  return (
    <Badge variant={variant} className={cn("h-6 rounded-md px-2", level === "full" ? "bg-warning/10 text-warning" : level !== "none" && "bg-accent text-primary", className)}>
      <copy.icon data-icon="inline-start" />
      {copy.label}
      {amount !== undefined && <span className="ml-1 border-l border-current/25 pl-1.5 tabular-nums">{amount}<span className="sr-only">{amount === 1 ? " mailbox" : " mailboxes"}</span></span>}
    </Badge>
  )
}

/** Shown in place of a view whose data did not load. */
export function LoadError({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>This did not load</AlertTitle>
      <AlertDescription>{saidOf(error)}</AlertDescription>
      {retry ? (
        <AlertAction>
          <Button size="sm" variant="outline" onClick={retry}>
            Try again
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  )
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-20 w-full rounded-xl" />
      ))}
    </div>
  )
}
