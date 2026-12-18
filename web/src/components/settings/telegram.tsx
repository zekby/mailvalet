// Telegram: the person's chat with this copy's bot (src/telegram/README.md). Connect makes a one-use link, shown as a QR code for a
// phone and a button for this device, and the panel watches until the chat is linked. Then the switches, and Disconnect.
import { useEffect, useState } from "react"
import { siTelegram } from "simple-icons"
import { renderSVG } from "uqr"
import { SettingsMark, SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useLinkWatch, useTelegram, useTelegramLink } from "@/lib/queries"
import { when } from "@/lib/time"
import type { SwitchesBody, TelegramState } from "../../../../src/panel/types.ts"

const MARK = `<svg viewBox="0 0 24 24"><path fill="currentColor" d="${siTelegram.path}"/></svg>`

type SwitchKey = keyof SwitchesBody
const SWITCHES: { key: SwitchKey; title: string; says: string; note?: string }[] = [
  { key: "asks", title: "Sends waiting", says: "Tell you in Telegram when an agent wants to send. No email notice goes when Telegram takes it." },
  { key: "approve", title: "Approve in Telegram", says: "Show a draft in the chat when you ask, read from your mailbox then, so you can send from there. Turning it on takes a recent sign-in.", note: "Off by default" },
  { key: "alerts", title: "Security alerts", says: "A mailbox needs connecting again, a new browser signs in, or a manager changes something." },
]

export function TelegramSection({ telegram }: { telegram: TelegramState }) {
  const [link, setLink] = useState<{ url: string; minutes: number } | null>(null)
  const make = useTelegramLink()
  const { change, unlink } = useTelegram()
  useEffect(() => {
    if (!telegram.linked || !link) return
    setLink(null)
    toast.add({ type: "success", title: "Telegram connected", description: "Your chat now hears about this account." })
  }, [telegram.linked, link])
  if (!telegram.on) return null
  const connect = () =>
    make.mutate(undefined, {
      onSuccess: (made) => setLink({ url: made.link, minutes: made.minutes }),
      onError: (error) => toast.add({ type: "error", title: "Not connected", description: saidOf(error) }),
    })
  const flip = (key: SwitchKey, on: boolean) =>
    change.mutate({ [key]: on }, { onError: (error) => toast.add({ type: "error", title: "Not changed", description: saidOf(error) }) })
  const shown = (key: SwitchKey): boolean => (change.isPending && change.variables?.[key] !== undefined ? Boolean(change.variables[key]) : telegram[key])
  return (
    <SettingsSection title="Telegram" description="Hear about waiting sends, pause every agent from your phone, and get security alerts.">
      <SettingsRows>
        <SettingsRow>
          <SettingsMark><span className="contents" dangerouslySetInnerHTML={{ __html: MARK }} /></SettingsMark>
          <ItemContent>
            <ItemTitle>
              Telegram
              {telegram.linked ? <Badge variant="secondary">Connected</Badge> : null}
            </ItemTitle>
            <ItemDescription>{telegram.linked && telegram.linkedAt ? `Connected ${when(telegram.linkedAt)}` : "Not connected"}</ItemDescription>
          </ItemContent>
          <ItemActions>
            {telegram.linked ? (
              <Button size="sm" variant="outline" className="text-destructive" disabled={unlink.isPending} onClick={() => unlink.mutate(undefined, { onError: (error) => toast.add({ type: "error", title: "Not disconnected", description: saidOf(error) }) })}>
                {unlink.isPending ? <Spinner data-icon="inline-start" /> : null}
                Disconnect
              </Button>
            ) : (
              <Button size="sm" disabled={make.isPending} onClick={connect}>
                {make.isPending ? <Spinner data-icon="inline-start" /> : null}
                Connect
              </Button>
            )}
          </ItemActions>
        </SettingsRow>
        {telegram.linked
          ? SWITCHES.map((one) => (
              <SettingsRow key={one.key}>
                <ItemContent>
                  <ItemTitle>
                    <label htmlFor={`telegram-${one.key}`}>{one.title}</label>
                    {one.note ? <Badge variant="outline">{one.note}</Badge> : null}
                  </ItemTitle>
                  <ItemDescription id={`telegram-${one.key}-about`} className="line-clamp-none">{one.says}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Switch id={`telegram-${one.key}`} aria-describedby={`telegram-${one.key}-about`} checked={shown(one.key)} disabled={change.isPending} onCheckedChange={(next) => flip(one.key, next)} />
                </ItemActions>
              </SettingsRow>
            ))
          : null}
      </SettingsRows>
      <ConnectDialog link={link} close={() => setLink(null)} />
    </SettingsSection>
  )
}

function ConnectDialog({ link, close }: { link: { url: string; minutes: number } | null; close: () => void }) {
  const open = link !== null
  useLinkWatch(open)
  // Black on white whatever the theme: a phone's camera reads that best.
  const qr = link ? renderSVG(link.url, { border: 2, pixelSize: 4, blackColor: "#000", whiteColor: "#fff" }) : ""
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect Telegram</DialogTitle>
          <DialogDescription>Scan the code with your phone, or open Telegram on this device, then tap Start.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-4 rounded-lg border bg-muted p-3">
          <div aria-label="QR code of the Telegram link" role="img" className="shrink-0 overflow-hidden rounded-md border [&_svg]:block [&_svg]:size-28" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Button render={<a href={link?.url} target="_blank" rel="noreferrer" />} nativeButton={false}>
              Open Telegram
            </Button>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner />
              Waiting for Telegram…
            </p>
            <p className="text-xs text-muted-foreground">The link works once, for {link?.minutes ?? 0} minutes.</p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
