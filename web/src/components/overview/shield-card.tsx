// What Mailvalet kept from the person's agents in the Overview's days, by group. Each group counts in a unit of its own, so
// no total adds them up. A row opens the calls that met it.
import { ShieldCheckIcon } from "lucide-react"
import { RankList } from "@/components/overview/overview-charts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { SHIELD_GROUPS, SHIELD_LABELS } from "@/lib/shield"
import { SHIELD_GROUP, SHIELD_KINDS } from "../../../../src/core/shield.ts"
import type { Shield } from "../../../../src/panel/types.ts"

export function ShieldCard({ shield, days }: { shield: Shield; days: number }) {
  const met = SHIELD_KINDS.filter((kind) => (shield[kind] ?? 0) > 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheckIcon className="size-4 text-primary" aria-hidden="true" />Shield</CardTitle>
        <CardDescription>What Mailvalet kept from your agents in the last {days} days. Counts only, no word of an email.</CardDescription>
      </CardHeader>
      <CardContent>
        {met.length === 0 ? <p className="text-sm text-muted-foreground">Nothing to keep back in these days.</p> : (
          <div className="grid gap-8 md:grid-cols-3 md:gap-10">
            {SHIELD_GROUPS.map(({ group, title, unit }) => (
              <div key={group} className="space-y-4">
                <div>
                  <h3 className="font-medium">{title}</h3>
                  <p className="text-xs text-muted-foreground">{unit}</p>
                </div>
                <RankList
                  empty="None."
                  rows={met
                    .filter((kind) => SHIELD_GROUP[kind] === group)
                    .sort((a, b) => (shield[b] ?? 0) - (shield[a] ?? 0))
                    .map((kind) => ({ key: kind, name: SHIELD_LABELS[kind], calls: shield[kind] ?? 0, to: `/panel/activity?shield=${kind}` }))}
                />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
