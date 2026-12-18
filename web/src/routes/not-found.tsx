import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"

export function NotFound() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>Nothing here</EmptyTitle>
        <EmptyDescription>This page of the panel does not exist.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/panel/agents" />} nativeButton={false} variant="outline">
          Go to agents
        </Button>
      </EmptyContent>
    </Empty>
  )
}
