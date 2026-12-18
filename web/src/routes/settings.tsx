// Settings: the switch that pauses every agent, the Telegram chat, notices, the managers, how the person signs in and where they
// are signed in, and deleting the account.
import { ListSkeleton, LoadError } from "@/components/bits"
import { ManagersSection } from "@/components/managers/managers-section"
import { DeleteAccount } from "@/components/settings/delete-account"
import { NotificationsSection } from "@/components/settings/notifications"
import { SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
import { SessionsSection } from "@/components/settings/sessions"
import { SignInMethods } from "@/components/settings/sign-in-methods"
import { TelegramSection } from "@/components/settings/telegram"
import { PageHeader } from "@/components/shell"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { usePanelState, usePause } from "@/lib/queries"
import type { PanelState } from "../../../src/panel/types.ts"

export function SettingsView() {
  const state = usePanelState()
  return (
    <>
      <PageHeader title="Settings" description="Your account, how you sign in, and the controls that hold for every agent." />
      {state.isPending ? <ListSkeleton rows={3} /> : state.isError ? <LoadError error={state.error} retry={() => state.refetch()} /> : <Settings state={state.data} />}
    </>
  )
}

function Settings({ state }: { state: PanelState }) {
  return (
    <div className="flex flex-col">
      <SettingsSection title="Agents" description="One switch for every agent and every mailbox.">
        <SettingsRows>
          <PauseRow paused={state.paused} />
        </SettingsRows>
      </SettingsSection>
      <TelegramSection telegram={state.telegram} />
      <NotificationsSection />
      <ManagersSection />
      <SignInMethods state={state} />
      <SessionsSection />
      <DeleteAccount email={state.me.email} />
    </div>
  )
}

function PauseRow({ paused }: { paused: boolean }) {
  const pause = usePause()
  return (
    <SettingsRow>
      <ItemContent>
        <ItemTitle><label htmlFor="pause">Pause all agents</label></ItemTitle>
        <ItemDescription id="pause-about" className="line-clamp-none">Block agent calls and hold sending. Resume any time with the same permissions.</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Switch
          id="pause"
          aria-describedby="pause-about"
          checked={pause.isPending ? (pause.variables ?? paused) : paused}
          disabled={pause.isPending}
          onCheckedChange={(next) =>
            pause.mutate(next, {
              onSuccess: () => toast.add({ type: "success", title: next ? "Every agent is paused" : "Agents can work again" }),
              onError: (error) => toast.add({ type: "error", title: "Not changed", description: saidOf(error) }),
            })
          }
        />
      </ItemActions>
    </SettingsRow>
  )
}
