import { createBrowserRouter, Navigate } from "react-router"
import { RouteError } from "@/components/route-error"
import { Shell } from "@/components/shell"

// Every /panel path answers with the one page (src/pages/panel.ts); these are the views inside it. Each loads when it is first
// opened, so the page itself carries only the frame.
export const router = createBrowserRouter([
  {
    path: "/panel",
    element: <Shell />,
    errorElement: <RouteError />,
    hydrateFallbackElement: null,
    children: [
      { index: true, element: <Navigate to="/panel/overview" replace /> },
      { path: "overview", lazy: () => import("@/routes/overview").then((view) => ({ Component: view.OverviewView })) },
      { path: "agents", lazy: () => import("@/routes/agents").then((view) => ({ Component: view.AgentsView })) },
      { path: "agents/:clientId", lazy: () => import("@/routes/agent").then((view) => ({ Component: view.AgentView })) },
      { path: "agents/:clientId/:mailboxId", lazy: () => import("@/routes/grant").then((view) => ({ Component: view.GrantView })) },
      { path: "mailboxes", lazy: () => import("@/routes/mailboxes").then((view) => ({ Component: view.MailboxesView })) },
      { path: "domains", lazy: () => import("@/routes/domains").then((view) => ({ Component: view.DomainsView })) },
      { path: "domains/new", lazy: () => import("@/routes/domain-new").then((view) => ({ Component: view.NewDomainView })) },
      { path: "domains/:domainId", lazy: () => import("@/routes/domain").then((view) => ({ Component: view.DomainView })) },
      { path: "approvals", lazy: () => import("@/routes/approvals").then((view) => ({ Component: view.ApprovalsView })) },
      { path: "activity", lazy: () => import("@/routes/activity").then((view) => ({ Component: view.ActivityView })) },
      { path: "settings", lazy: () => import("@/routes/settings").then((view) => ({ Component: view.SettingsView })) },
      { path: "*", lazy: () => import("@/routes/not-found").then((view) => ({ Component: view.NotFound })) },
    ],
  },
  { path: "*", element: <Navigate to="/panel" replace /> },
])
