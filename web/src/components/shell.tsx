// The frame of every panel view: the top bar, the six section links (a tab bar on a phone), the account menu with Settings, and the pause notice.
import type { LucideIcon } from "lucide-react"
import { ActivityIcon, ArrowUpRightIcon, BookOpenIcon, BotIcon, GlobeIcon, InboxIcon, LayoutDashboardIcon, LogOutIcon, PauseIcon, PlayIcon, SettingsIcon, ShieldCheckIcon, UserRoundIcon } from "lucide-react"
import { useLayoutEffect, useRef } from "react"
import { NavLink, Outlet, ScrollRestoration, useLocation, useNavigationType } from "react-router"
import { cn } from "cn"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { usePanelState, usePause } from "@/lib/queries"
import { Mark } from "./mark"

type Section = { to: string; label: string; icon: LucideIcon }

const SETTINGS = "/panel/settings"

const SECTIONS: readonly Section[] = [
  { to: "/panel/overview", label: "Overview", icon: LayoutDashboardIcon },
  { to: "/panel/agents", label: "Agents", icon: BotIcon },
  { to: "/panel/mailboxes", label: "Mailboxes", icon: InboxIcon },
  { to: "/panel/domains", label: "Domains", icon: GlobeIcon },
  { to: "/panel/approvals", label: "Approvals", icon: ShieldCheckIcon },
  { to: "/panel/activity", label: "Activity", icon: ActivityIcon },
]

function WaitingCount({ className }: { className?: string }) {
  const { data } = usePanelState()
  if (!data?.waiting) return null
  return (
    <Badge className={cn("h-4.5 min-w-4.5 px-1 tabular-nums", className)} aria-label={`${data.waiting} waiting`}>
      {data.waiting}
    </Badge>
  )
}

function TopLinks() {
  return (
    <nav aria-label="Panel" className="flex h-full items-stretch gap-4 max-lg:hidden xl:gap-6">
      {SECTIONS.map((section) => (
        <NavLink
          key={section.to}
          to={section.to}
          className={({ isActive }) =>
            cn(
              "relative inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
              isActive && "text-primary after:absolute after:inset-x-0 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-current"
            )
          }
        >
          {section.label}
          {section.to === "/panel/approvals" ? <WaitingCount /> : null}
        </NavLink>
      ))}
    </nav>
  )
}

function TabBar() {
  return (
    <nav
      aria-label="Panel"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t h-(--tab-height) bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {SECTIONS.map((section) => (
        <NavLink
          key={section.to}
          to={section.to}
          className={({ isActive }) =>
            cn("relative flex min-w-0 flex-col items-center justify-center gap-1 text-[0.65625rem] font-medium text-muted-foreground", isActive && "text-primary")
          }
        >
          <section.icon aria-hidden="true" className="size-5" />
          {section.label}
          {section.to === "/panel/approvals" ? <WaitingCount className="absolute top-1 left-1/2 ml-1.5 ring-2 ring-background" /> : null}
        </NavLink>
      ))}
    </nav>
  )
}

/** The person's initial, or a figure until their address loads. */
const initialOf = (email: string | undefined) => (email ? email.charAt(0).toUpperCase() : <UserRoundIcon />)

function AccountMenu() {
  const { data } = usePanelState()
  const { pathname } = useLocation()
  const signOut = useRef<HTMLFormElement>(null)
  const email = data?.me.email
  return (
    <>
      {/* Sign out is a form post the Worker answers with a redirect (src/pages/account.tsx). */}
      <form ref={signOut} method="post" action="/sign-out" hidden />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="rounded-full" aria-label="Account and settings" />}>
          <Avatar className={cn(pathname.startsWith(SETTINGS) && "ring-2 ring-primary ring-offset-2 ring-offset-background")}>
            <AvatarFallback className="bg-primary text-[0.8125rem] font-semibold text-primary-foreground">{initialOf(email)}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col gap-0.5 px-2 py-1.5">
              Signed in as
              <span className="truncate text-sm text-foreground" title={email}>{email}</span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem render={<NavLink to={SETTINGS} />}>
              <SettingsIcon />
              Settings
            </DropdownMenuItem>
            <DropdownMenuItem render={<a href="/docs" target="_blank" rel="noopener" />}>
              <BookOpenIcon />
              Docs
              <ArrowUpRightIcon className="ml-auto" />
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => signOut.current?.requestSubmit()}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

function PausedNotice() {
  const { data } = usePanelState()
  const pause = usePause()
  if (!data?.paused) return null
  const resume = () => pause.mutate(false, { onError: (error) => toast.add({ type: "error", title: saidOf(error) }) })
  return (
    <div className="mx-auto w-full max-w-[1160px] px-4 pt-4 sm:px-6">
      <Alert className="border-warning/40 bg-warning/10">
        <PauseIcon />
        <AlertTitle>Every agent is paused</AlertTitle>
        <AlertDescription>Agents can sign in, but every call they make is refused until you resume.</AlertDescription>
        <AlertAction>
          <Button size="sm" onClick={resume} disabled={pause.isPending}>
            {pause.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
            Resume
          </Button>
        </AlertAction>
      </Alert>
    </div>
  )
}

function RouteFocus() {
  const { pathname } = useLocation()
  const navigation = useNavigationType()
  const previous = useRef(pathname)
  useLayoutEffect(() => {
    const section = SECTIONS.find(({ to }) => pathname === to || pathname.startsWith(to + "/"))
    const label = pathname.startsWith("/panel/agents/") && pathname.split("/").length === 5
      ? "Mailbox access" : pathname === "/panel/domains/new" ? "Add domain" : pathname.startsWith(SETTINGS) ? "Settings" : section?.label
    document.title = (label ?? "Panel") + " · Mailvalet"
    if (previous.current !== pathname && navigation !== "POP") {
      document.getElementById("main")?.focus({ preventScroll: true })
    }
    previous.current = pathname
  }, [navigation, pathname])
  return <ScrollRestoration />
}

export function Shell() {
  usePanelState(true)
  return (
    <div className="flex min-h-dvh flex-col">
      <RouteFocus />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background">
        <div className="mx-auto flex h-15 w-full max-w-[1160px] items-center gap-3 px-4 sm:px-6 lg:h-17 lg:gap-8 xl:gap-12">
          <a href="/" className="mr-auto flex shrink-0 items-center gap-2 text-[1.125rem] font-semibold tracking-[-0.04em] lg:mr-0" aria-label="Mailvalet home">
            <Mark className="size-7" />
            Mailvalet
          </a>
          <TopLinks />
          <div className="ml-auto shrink-0">
            <AccountMenu />
          </div>
        </div>
      </header>
      <PausedNotice />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1160px] flex-1 px-4 pt-6 pb-[calc(var(--tab-height)+2rem)] outline-none sm:px-6 sm:pt-9 lg:pb-16">
        <Outlet />
      </main>
      <TabBar />
    </div>
  )
}

/** The heading of one view, with its actions on the right (below it on a phone). */
export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
      <div className="min-w-0 grow space-y-1.5">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.035em] sm:text-[2.125rem]">{title}</h1>
        {description ? <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}
