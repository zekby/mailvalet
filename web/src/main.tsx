import { QueryClientProvider } from "@tanstack/react-query"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider } from "react-router"
import { Toaster } from "@/components/ui/toast"
import { queryClient } from "@/lib/queries"
import { router } from "./router"
import "./index.css"

// `bun run dev:mock` answers /api/panel from made-up data in the browser. The branch is dropped from every build.
if (import.meta.env.MODE === "mock") await import("./dev/mock")

const root = document.getElementById("root")
if (!root) throw new Error("The page has no #root.")

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Toaster>
        <RouterProvider router={router} />
      </Toaster>
    </QueryClientProvider>
  </StrictMode>
)
