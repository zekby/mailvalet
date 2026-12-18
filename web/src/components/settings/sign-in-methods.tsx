// How the person signs in: a code to their address, when the installation sends mail; a Google or GitHub account once they link it here.
import google from "@lobehub/icons-static-svg/icons/google-color.svg?raw"
import { MailIcon } from "lucide-react"
import { useEffect } from "react"
import { useSearchParams } from "react-router"
import { siGithub } from "simple-icons"
import { SettingsMark, SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useLinkSignIn, useUnlinkSignIn } from "@/lib/queries"
import type { PanelState, Provider } from "../../../../src/panel/types.ts"

const PROVIDERS: Record<Provider, { name: string; mark: string }> = {
  google: { name: "Google", mark: google },
  github: { name: "GitHub", mark: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="${siGithub.path}"/></svg>` },
}

export function SignInMethods({ state }: { state: PanelState }) {
  const [params, setParams] = useSearchParams()
  const failed = params.get("link") === "failed"
  useEffect(() => {
    if (!failed) return
    toast.add({ type: "error", title: "Not connected", description: "That account was not connected. It may already be connected to another Mailvalet account." })
    setParams({}, { replace: true })
  }, [failed, setParams])
  const mail = state.noticesByMail
  return (
    <SettingsSection title="Sign-in" description={mail ? "Ways you can sign in to this panel. A code by email always works." : "Ways you can sign in to this panel."}>
      <SettingsRows>
        <SettingsRow>
          <SettingsMark><MailIcon /></SettingsMark>
          <ItemContent className="min-w-0">
            <ItemTitle>Code by email</ItemTitle>
            <ItemDescription className="line-clamp-none wrap-anywhere">{mail ? state.me.email : "This installation sends no email, so it sends no codes."}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Badge variant="secondary">{mail ? "Always on" : "Off"}</Badge>
          </ItemActions>
        </SettingsRow>
        {state.signIn.map((one) => (
          <ProviderRow key={one.provider} provider={one.provider} linked={one.linked} />
        ))}
      </SettingsRows>
    </SettingsSection>
  )
}

function ProviderRow({ provider, linked }: { provider: Provider; linked: boolean }) {
  const link = useLinkSignIn()
  const unlink = useUnlinkSignIn()
  const { name, mark } = PROVIDERS[provider]
  const busy = link.isPending || unlink.isPending
  const change = () =>
    linked
      ? unlink.mutate(provider, {
          onSuccess: () => toast.add({ type: "success", title: `${name} removed`, description: "It no longer signs you in." }),
          onError: (error) => toast.add({ type: "error", title: "Not removed", description: saidOf(error) }),
        })
      : link.mutate(provider, { onError: (error) => toast.add({ type: "error", title: "Not connected", description: saidOf(error) }) })
  return (
    <SettingsRow>
      <SettingsMark><span className="contents" dangerouslySetInnerHTML={{ __html: mark }} /></SettingsMark>
      <ItemContent>
        <ItemTitle>{name}</ItemTitle>
        <ItemDescription>{linked ? "Connected" : "Not connected"}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button size="sm" variant="outline" aria-label={(linked ? "Remove " : "Connect ") + name} disabled={busy} onClick={change}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          {linked ? "Remove" : "Connect"}
        </Button>
      </ItemActions>
    </SettingsRow>
  )
}
