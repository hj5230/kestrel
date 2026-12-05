// Subscribe while mounted, without resubscribing when the listener closes over fresh render state.
import { useEffect, useRef } from "preact/hooks"
import { appEvents, type AppTopics } from "./topics"

export function useAppEvent<K extends keyof AppTopics>(topic: K, listener: (payload: AppTopics[K]) => void) {
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => appEvents.subscribe(topic, (payload) => latest.current(payload)), [topic])
}
