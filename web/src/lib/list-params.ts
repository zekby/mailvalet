// A list's choices (search, filter, order, page) kept in the address, so a reload keeps them and the back button returns to the
// choice before.
import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router"
import { useDebounced } from "./use-debounced.ts"

const SEARCH_WAIT_MS = 250

type Choices = Record<string, string | number | undefined>

/** `read` takes the choices out of the address; anything it does not know reads as the default, left out. */
export function useListParams<Ask extends Choices>(read: (params: URLSearchParams) => Ask) {
  const [params, setParams] = useSearchParams()
  const ask = read(params)
  /** A new choice starts at the first page. `replace`: the entry is replaced, as typing does, so the way back skips the letters. */
  const change = (next: Partial<Ask>, replace = false) => {
    const kept = Object.entries({ ...ask, page: undefined, ...next }).filter((entry) => entry[1] !== undefined)
    setParams(new URLSearchParams(kept.map(([name, value]) => [name, String(value)])), { replace, preventScrollReset: !next.page })
  }
  return { ask, change, clear: () => setParams(new URLSearchParams(), { preventScrollReset: true }) }
}

/** `?page=` when it names a page past the first. */
export function pageIn(params: URLSearchParams): number | undefined {
  const page = Number(params.get("page"))
  return Number.isInteger(page) && page > 1 ? page : undefined
}

/** The text of a search box whose search `q` lives in the address. `search` is called once the typing stands still. */
export function useSearchBox(q: string | undefined, search: (q: string | undefined) => void): [string, (text: string) => void] {
  const [text, setText] = useState(q ?? "")
  const typed = useDebounced(text.trim(), SEARCH_WAIT_MS)
  // The search this box last put in the address: any other one came from the back button, and the box follows it.
  const searched = useRef(q ?? "")
  useEffect(() => {
    if (typed === (q ?? "")) return
    searched.current = typed
    search(typed || undefined)
    // Only what was typed moves the search; `q` and `search` are read as they are then.
  }, [typed])
  useEffect(() => {
    const now = q ?? ""
    if (now === searched.current) return
    searched.current = now
    setText(now)
  }, [q])
  return [text, setText]
}
