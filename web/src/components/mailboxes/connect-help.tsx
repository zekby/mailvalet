// How a person adds Mailvalet to an AI app: the MCP address for apps that sign in, and the header a key agent sends.
import { ArrowUpRightIcon } from "lucide-react"
import { CopyBlock, CopyField } from "@/components/bits"
import { Button } from "@/components/ui/button"
import { cursorInstallUrl, vscodeInstallUrl } from "../../../../src/core/install-links.ts"

const KEY_PLACEHOLDER = "mvk_your_key"

export function signInSteps(mcpUrl: string) {
  return (
    <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-6 text-muted-foreground marker:text-muted-foreground">
      <li>
        Add a remote MCP server in your AI app. Use the address below.
        <div className="mt-2 text-foreground">
          <CopyField value={mcpUrl} label="MCP address" />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" render={<a href={cursorInstallUrl(mcpUrl)} />} nativeButton={false}>
            Add to Cursor
            <ArrowUpRightIcon data-icon="inline-end" />
          </Button>
          <Button size="sm" variant="outline" render={<a href={vscodeInstallUrl(mcpUrl)} />} nativeButton={false}>
            Add to VS Code
            <ArrowUpRightIcon data-icon="inline-end" />
          </Button>
        </div>
      </li>
      <li>Sign in to Mailvalet and choose the app’s permissions for each mailbox.</li>
      <li>Open Agents to review or change permissions at any time.</li>
    </ol>
  )
}

/** A client config with the key in it: the shape most MCP clients read. */
export function keyConfig(mcpUrl: string, key = KEY_PLACEHOLDER): string {
  return JSON.stringify({ mcpServers: { mailvalet: { url: mcpUrl, headers: { Authorization: `Bearer ${key}` } } } }, null, 2)
}

export function KeySetup({ mcpUrl, keyValue }: { mcpUrl: string; keyValue?: string }) {
  return (
    <div className="flex flex-col gap-3 text-sm leading-6 text-muted-foreground">
      <p>
        Set the authorization header to <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8125rem] text-foreground">Authorization: Bearer {keyValue ? "<key>" : KEY_PLACEHOLDER}</code>. Use the configuration below in clients that support JSON.
      </p>
      <CopyBlock text={keyConfig(mcpUrl, keyValue)} label="config" />
    </div>
  )
}
