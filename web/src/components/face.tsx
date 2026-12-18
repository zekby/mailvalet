// The face of an agent and of a mailbox: a known one gets its mark, the rest their first letter on a colour of their own.
import { KeyRoundIcon } from "lucide-react"
import { cn } from "cn"
import { agentMarkOf } from "@/lib/agent-marks"
import { mailMarkOf } from "@/lib/mail-marks"

type Size = "sm" | "md" | "lg"

const SIZES: Record<Size, string> = { sm: "size-5 rounded-md text-[0.625rem]", md: "size-8 rounded-lg text-sm", lg: "size-11 rounded-xl text-lg" }

/** The same name gets the same colour each time. */
const hueOf = (name: string): number => [...name].reduce((sum, char) => (sum * 31 + (char.codePointAt(0) ?? 0)) % 360, 7)

type FaceProps = { name: string; mark: string | undefined; size: Size; round?: boolean; title?: string; className?: string; children?: React.ReactNode }

/** It is for the eye only: the name is always written beside it, or in its `title`. */
function Face({ name, mark, size, round, title, className, children }: FaceProps) {
  const box = cn("relative inline-grid shrink-0 place-items-center select-none", SIZES[size], round && "rounded-full", className)
  if (mark) {
    return (
      <span aria-hidden="true" title={title} className={cn(box, "border bg-popover text-foreground")}>
        {/* A mark is an SVG file bundled from an icon package, never text an agent or a mail server sent. */}
        <span className="grid size-full place-items-center [&>svg]:size-[58%]" dangerouslySetInnerHTML={{ __html: mark }} />
        {children}
      </span>
    )
  }
  return (
    <span aria-hidden="true" title={title} className={cn(box, "font-semibold text-white uppercase")} style={{ background: `oklch(0.52 0.13 ${hueOf(name)})` }}>
      {[...name.trim()][0] ?? "?"}
      {children}
    </span>
  )
}

type AgentFaceProps = { name: string; keyed?: boolean; size?: Size; title?: string; className?: string }

/** `keyed`: it signs in with a key the person made, which a small key tells on all but the smallest face. */
export function AgentFace({ name, keyed = false, size = "md", title, className }: AgentFaceProps) {
  return (
    <Face name={name} mark={agentMarkOf(name)} size={size} title={title} className={className}>
      {keyed && size !== "sm" ? (
        <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full border bg-background text-muted-foreground">
          <KeyRoundIcon className="size-2.5" />
        </span>
      ) : null}
    </Face>
  )
}

/** Round, so it is not taken for an agent. `server`: the host of its mail server; null once the mailbox is gone. */
export function MailboxFace({ address, server, size = "md", className }: { address: string; server: string | null; size?: Size; className?: string }) {
  return <Face name={address} mark={server ? mailMarkOf(server) : undefined} size={size} round className={className} />
}
