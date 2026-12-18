import { useEffect, useState } from "react"

/** `value`, once it has stood still for `ms`: what a search box asks the Worker with, so not every key is a request. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
