import { CheckIcon, CopyIcon } from "lucide-react"
import { Link } from "react-router"
import { useCopy } from "@/components/bits"
import { Button } from "@/components/ui/button"

const REQUEST = "Use Mailvalet to list the mailboxes you can access and what you can do in each."

export function FirstCall({ clientId }: { clientId?: string }) {
  const [copied, copy] = useCopy()
  const activity = clientId ? `/panel/activity?agent=${encodeURIComponent(clientId)}` : "/panel/activity"
  return (
    <section className="space-y-3 rounded-xl bg-paper p-5 text-sm">
      <h2 className="section-title">Try a first request</h2>
      <p className="leading-relaxed text-foreground/80">Paste this into your connected app. The agent can check permissions without reading messages.</p>
      <blockquote className="leading-relaxed font-medium">{REQUEST}</blockquote>
      <div className="flex flex-wrap items-center gap-4">
        <Button size="sm" variant="outline" onClick={() => copy(REQUEST)}>
          {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copied" : "Copy request"}
        </Button>
        <Link className="text-link" to={activity}>View activity</Link>
      </div>
    </section>
  )
}
