// Transient, synchronous notifications; durable UI state stays in signals.
export function createBus<Topics extends object>(onError: (topic: keyof Topics) => void = () => {}) {
  const groups: { [K in keyof Topics]?: Set<(payload: Topics[K]) => void> } = Object.create(null)
  return {
    subscribe<K extends keyof Topics>(topic: K, listener: (payload: Topics[K]) => void): () => void {
      const group = (groups[topic] ??= new Set())
      const entry = (payload: Topics[K]) => listener(payload)
      group.add(entry)
      return () => { group.delete(entry) }
    },
    publish<K extends keyof Topics>(topic: K, payload: Topics[K]) {
      const group = groups[topic]
      if (!group) return
      for (const entry of [...group]) {
        if (!group.has(entry)) continue
        try { entry(payload) } catch { try { onError(topic) } catch { /* Diagnostics are best-effort. */ } }
      }
    },
  }
}
