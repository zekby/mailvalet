// Connecting a mailbox, or connecting one again: by signing in at its provider where this copy can, else with an app password.
import { ServerIcon, TriangleAlertIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { PanelError, saidOf } from "@/lib/api"
import { APP_PASSWORD_HELP, useProviderOf } from "@/lib/app-passwords"
import { useConnect, usePanelState } from "@/lib/queries"
import type { ConnectError, MailboxAuth } from "../../../../src/panel/types.ts"
import { ProviderSignIn, SIGN_IN_NAMES, signInAt } from "./provider-sign-in"
import { NO_SERVERS, ServerFields } from "./server-fields"

const SERVER_PROBLEMS: readonly string[] = ["no_server", "no_smtp", "bad_server", "unreachable"] satisfies ConnectError[]

/** `mailboxId`, `address`: the mailbox to connect again, and `auth` how it signs in; null, empty and null for a new one. */
export function ConnectDialog({ open, mailboxId, address: start, auth, onOpenChange }: { open: boolean; mailboxId: string | null; address: string; auth: MailboxAuth | null; onOpenChange: (open: boolean) => void }) {
  const again = start !== ""
  const [address, setAddress] = useState(start)
  const [password, setPassword] = useState("")
  const [servers, setServers] = useState(NO_SERVERS)
  const [advanced, setAdvanced] = useState(false)
  const connect = useConnect()
  const signIns = usePanelState().data?.mailSignIn ?? []
  const { provider, checking } = useProviderOf(address)
  const help = provider ? APP_PASSWORD_HELP[provider] : null
  const noPassword = help && !help.url ? help : null
  const via = signInAt(again && auth && auth !== "password" ? auth : provider, signIns)
  // A mailbox that signs in at its provider is connected again the same way.
  const passwordOff = via !== null && (!!noPassword || (again && auth === via))
  const viaName = via ? SIGN_IN_NAMES[via] : ""
  const blocked = !!noPassword || checking || !address.includes("@") || !address.split("@")[1]
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (connect.isError) {
      notice.current?.focus({ preventScroll: true })
      notice.current?.scrollIntoView({ block: "start" })
    }
  }, [connect.isError])
  const asked = connect.error instanceof PanelError && connect.error.code === "confirm" && connect.variables?.address === address.trim() ? connect.error.servers : []
  const submit = (approved = "") => {
    if (blocked || !password || connect.isPending) return
    connect.mutate(
      {
        address: address.trim(),
        password,
        ...(servers.server.trim() ? { server: servers.server.trim() } : {}),
        ...(servers.imap.trim() ? { imap: servers.imap.trim() } : {}),
        ...(servers.smtp.trim() ? { smtp: servers.smtp.trim() } : {}),
        ...(servers.username.trim() ? { username: servers.username.trim() } : {}),
        ...(approved.length > 0 ? { approved } : {}),
      },
      {
        onSuccess: () => {
          toast.add({ type: "success", title: again ? "Mailbox reconnected" : "Mailbox connected", description: address.trim() })
          onOpenChange(false)
        },
        onError: (error) => error instanceof PanelError && SERVER_PROBLEMS.includes(error.code) && setAdvanced(true),
      }
    )
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{again ? "Reconnect mailbox" : "Connect a mailbox"}</DialogTitle>
          <DialogDescription>
            {passwordOff
              ? `Approve mail access at ${viaName}. ${again ? "Your existing agent permissions will stay the same." : "You’ll choose agent permissions separately."}`
              : again
                ? "Create a new app password in your mail provider’s settings. Your existing agent permissions will stay the same."
                : "Use a dedicated app password. You’ll choose agent permissions separately."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FieldGroup>
            {connect.isError && (
              <div tabIndex={-1} ref={notice} className="outline-none">
                {asked.length ? (
                  <Alert>
                    <ServerIcon />
                    <AlertTitle>Which servers does your provider use?</AlertTitle>
                    <AlertDescription>
                      <p>{saidOf(connect.error)}</p>
                      {asked.map((choice) => (
                        <Button key={choice} type="button" variant="outline" size="sm" className="h-auto w-full justify-start whitespace-normal break-all text-left" onClick={() => submit(choice)}>
                          Sign in via {choice}
                        </Button>
                      ))}
                    </AlertDescription>
                  </Alert>
                ) : (
                  <Alert variant="destructive">
                    <TriangleAlertIcon />
                    <AlertTitle>Not connected</AlertTitle>
                    <AlertDescription>{saidOf(connect.error)}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}
            <Field>
              <FieldLabel htmlFor="connect-address">Email address</FieldLabel>
              <Input id="connect-address" type="email" autoComplete="email" required value={address} onChange={(event) => {
                setAddress(event.target.value)
                connect.reset()
                setPassword("")
                setServers(NO_SERVERS)
              }} readOnly={again || connect.isPending} placeholder="you@example.com" aria-describedby={noPassword && !via ? "connect-address-help" : undefined} />
              {checking && <FieldDescription role="status">Checking provider…</FieldDescription>}
              {noPassword && !via ? <FieldDescription role="status" id="connect-address-help" className="text-warning">{noPassword.said} Try another provider.</FieldDescription> : null}
            </Field>
            {via ? <ProviderSignIn provider={via} address={address} mailboxId={mailboxId} disabled={checking || connect.isPending} /> : null}
            {passwordOff ? null : <>
            {via ? <p className="text-sm text-muted-foreground">Or use an app password:</p> : null}
            <Field hidden={!!noPassword}>
              <FieldLabel htmlFor="connect-password">App password</FieldLabel>
              <Input id="connect-password" type="password" autoComplete="off" disabled={blocked} required maxLength={500} value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="connect-password-help" />
              <FieldDescription id="connect-password-help">
                Keep your main password private. You can revoke an app password at any time.
                {help?.url ? (
                  <>
                    {" "}
                    <a href={help.url} target="_blank" rel="noreferrer">
                      Create one with {help.service}
                    </a>
                    . {help.said}
                  </>
                ) : null}
              </FieldDescription>
            </Field>
            <ServerFields hidden={!!noPassword} open={advanced} onOpenChange={setAdvanced} value={servers} onChange={setServers} />
            </>}
            {connect.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">
                Connecting to your mail server…
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              {passwordOff ? null : (
                <Button type="submit" hidden={!!noPassword} disabled={connect.isPending || blocked || !password}>
                  {connect.isPending ? <Spinner data-icon="inline-start" /> : null}
                  {again ? "Reconnect" : "Connect"}
                </Button>
              )}
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  )
}
