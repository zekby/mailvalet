// Adding an agent: how an app signs in through Mailvalet, or a key made here for an app that takes one.
import { KeyRoundIcon, SlidersHorizontalIcon } from "lucide-react"
import { useState } from "react"
import { useNavigate } from "react-router"
import { CopyField } from "@/components/bits"
import { KeySetup, signInSteps } from "@/components/mailboxes/connect-help"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { saidOf } from "@/lib/api"
import { useNewAgent } from "@/lib/queries"
import { NAME_MAX } from "../../../../src/auth/agent-keys.ts"
import type { NewAgent, PanelState } from "../../../../src/panel/types.ts"

export function AddAgent({ open, onOpenChange, state }: { open: boolean; onOpenChange: (open: boolean) => void; state: PanelState }) {
  const [made, setMade] = useState<(NewAgent & { name: string }) | null>(null)
  const close = (next: boolean) => {
    onOpenChange(next)
    if (!next) setMade(null)
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
        {made ? (
          <KeyMade made={made} mcpUrl={state.mcpUrl} close={() => close(false)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add an agent</DialogTitle>
              <DialogDescription>Choose the connection method your AI app supports.</DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="sign-in">
              <TabsList className="w-full">
                <TabsTrigger value="sign-in">App sign-in</TabsTrigger>
                <TabsTrigger value="key">API key</TabsTrigger>
              </TabsList>
              <TabsContent value="sign-in" className="pt-3">
                {signInSteps(state.mcpUrl)}
              </TabsContent>
              <TabsContent value="key" className="pt-3">
                <MakeKey state={state} onMade={setMade} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function MakeKey({ state, onMade }: { state: PanelState; onMade: (made: NewAgent & { name: string }) => void }) {
  const [name, setName] = useState("")
  const create = useNewAgent()
  const keyAgents = state.counts.keyAgents
  const full = keyAgents >= state.limits.keyAgents
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        create.mutate({ name: name.trim() }, { onSuccess: (made) => onMade({ ...made, name: name.trim() }) })
      }}
    >
      <FieldGroup>
        <Field data-invalid={create.isError || undefined}>
          <FieldLabel htmlFor="agent-name">Name</FieldLabel>
          <Input id="agent-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Home assistant" maxLength={NAME_MAX} required autoComplete="off" />
          <FieldDescription>
            Use a name you’ll recognize. {keyAgents} of {state.limits.keyAgents} API keys in use.
          </FieldDescription>
          {create.isError ? <FieldError>{saidOf(create.error)}</FieldError> : null}
        </Field>
        <DialogFooter>
          <Button type="submit" disabled={!name.trim() || create.isPending || full}>
            {create.isPending ? <Spinner data-icon="inline-start" /> : <KeyRoundIcon data-icon="inline-start" />}
            Create key
          </Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

function KeyMade({ made, mcpUrl, close }: { made: NewAgent & { name: string }; mcpUrl: string; close: () => void }) {
  const navigate = useNavigate()
  return (
    <>
      <DialogHeader>
        <DialogTitle>API key for {made.name}</DialogTitle>
        <DialogDescription>Copy this key now. You’ll only see it once. You can replace it in the agent’s settings.</DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-4">
        <CopyField value={made.key} label="key" secret />
        <KeySetup mcpUrl={mcpUrl} keyValue={made.key} />
        <Alert>
          <SlidersHorizontalIcon />
          <AlertTitle>Choose mailbox permissions</AlertTitle>
          <AlertDescription>This agent can’t access any mailbox yet.</AlertDescription>
        </Alert>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Done
        </Button>
        <Button
          onClick={() => {
            close()
            navigate(`/panel/agents/${encodeURIComponent(made.clientId)}`)
          }}
        >
          Set access
        </Button>
      </DialogFooter>
    </>
  )
}
