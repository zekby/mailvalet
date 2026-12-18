// How the person hears of sends waiting, mailboxes to connect again and domains that closed: a mail switch for each, on until
// turned off, and a signed HTTPS webhook for their own tools (notify-webhook.tsx). A notice names agents and mailboxes, never a mail.
import { ListSkeleton, LoadError } from "@/components/bits"
import { WebhookRow } from "@/components/settings/notify-webhook"
import { SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useNotifications, useSetNotifications } from "@/lib/controls-queries"
import type { MailSwitches, Notifications } from "../../../../src/panel/types.ts"

type Kind = keyof MailSwitches
const MAIL: { key: Kind; title: string; says: string }[] = [
  { key: "asks", title: "Sends waiting", says: "Email you when an agent asks to send. When Telegram tells you, no email goes." },
  { key: "reconnect", title: "Mailbox to connect again", says: "Email you when a mail server stops taking a mailbox's login." },
  { key: "domains", title: "Domain closed", says: "Email you when a domain's DNS proof is gone and its agent inboxes close." },
]

export function NotificationsSection() {
  const notifications = useNotifications()
  return (
    <SettingsSection title="Notifications" description="Email notices, and a signed webhook for your own tools. A notice names agents and mailboxes, never a mail.">
      {notifications.isPending ? (
        <ListSkeleton rows={2} />
      ) : notifications.isError ? (
        <LoadError error={notifications.error} retry={() => notifications.refetch()} />
      ) : (
        <Rows view={notifications.data} />
      )}
    </SettingsSection>
  )
}

function Rows({ view }: { view: Notifications }) {
  const set = useSetNotifications()
  const shown = (key: Kind): boolean => (set.isPending && set.variables?.[key] !== undefined ? Boolean(set.variables[key]) : view.mail[key])
  const flip = (key: Kind, on: boolean) => set.mutate({ [key]: on }, { onError: (error) => toast.add({ type: "error", title: "Not changed", description: saidOf(error) }) })
  return (
    <SettingsRows>
      {view.byMail
        ? MAIL.map((one) => (
            <SettingsRow key={one.key}>
              <ItemContent>
                <ItemTitle><label htmlFor={`notify-${one.key}`}>{one.title}</label></ItemTitle>
                <ItemDescription id={`notify-${one.key}-about`} className="line-clamp-none">{one.says}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch id={`notify-${one.key}`} aria-describedby={`notify-${one.key}-about`} checked={shown(one.key)} disabled={set.isPending} onCheckedChange={(next) => flip(one.key, next)} />
              </ItemActions>
            </SettingsRow>
          ))
        : null}
      <WebhookRow view={view} />
    </SettingsRows>
  )
}
