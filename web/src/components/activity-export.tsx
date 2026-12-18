// Saves the activity of the filter shown as a file: CSV for a spreadsheet, JSON Lines for a script. The newest calls up to the
// Worker's cap, by ids, names, outcomes, times and shield counts: nothing of a mail (src/panel/queries/export.ts).
import { DownloadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useExportActivity } from "@/lib/controls-queries"
import type { ActivityFilter, ExportFormat } from "../../../src/panel/types.ts"

const FORMATS: { format: ExportFormat; label: string }[] = [
  { format: "csv", label: "Export CSV" },
  { format: "jsonl", label: "Export JSON Lines" },
]

export function ActivityExport({ only }: { only: ActivityFilter }) {
  const save = useExportActivity()
  const start = (format: ExportFormat) =>
    save.mutate({ ...only, format }, { onError: (error) => toast.add({ type: "error", title: "Not exported", description: saidOf(error) }) })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" disabled={save.isPending} />}>
        {save.isPending ? <Spinner /> : <DownloadIcon />} Export
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {FORMATS.map(({ format, label }) => (
          <DropdownMenuItem key={format} onClick={() => start(format)}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
