// Registered operations preserve synchronous results and async failures. Observers receive metadata only.
type Handler = (...args: never[]) => unknown
type Handlers = Record<string, Handler>

export interface OperationEvent {
  id: number
  kind: "command" | "query"
  name: string
  phase: "started" | "succeeded" | "failed"
}

export abstract class AppEvent {
  protected constructor(readonly type: string) {}
}

class Operation<K extends string, H extends Handler> extends AppEvent {
  declare readonly signature: H
  constructor(readonly name: K, readonly kind: OperationEvent["kind"]) {
    super(name)
    Object.freeze(this)
  }
}

type Catalog<R extends Handlers> = { readonly [K in keyof R & string]: Operation<K, R[K]> }

export function createRegistry<const Commands extends Handlers, const Queries extends Handlers>(
  commands: Commands, queries: Queries, observe: (event: OperationEvent) => void = () => {},
) {
  let next = 0
  function bind<const Registry extends Handlers>(kind: OperationEvent["kind"], registry: Registry) {
    const entries = Object.freeze({ ...registry })
    return function run<K extends keyof Registry & string>(name: K, ...args: Parameters<Registry[K]>): ReturnType<Registry[K]> {
      if (!Object.hasOwn(entries, name)) throw new Error(`Unregistered application ${kind}`)
      const id = ++next
      const report = (phase: OperationEvent["phase"]) => {
        try { observe({ id, kind, name, phase }) } catch { /* Observers cannot change operation behavior. */ }
      }
      report("started")
      try {
        const handler = entries[name] as (...input: Parameters<Registry[K]>) => ReturnType<Registry[K]>
        const result = handler(...args)
        if (result instanceof Promise) {
          return result.then(
            (value: unknown) => { report("succeeded"); return value },
            (error: unknown) => { report("failed"); throw error },
          ) as ReturnType<Registry[K]>
        }
        report("succeeded")
        return result
      } catch (error) {
        report("failed")
        throw error
      }
    }
  }
  for (const name of Object.keys(commands)) {
    if (Object.hasOwn(queries, name)) throw new Error(`Duplicate application operation: ${name}`)
  }
  const registered = new Map<AppEvent, Handler>()
  const command = bind("command", commands)
  const query = bind("query", queries)
  const events: Record<string, AppEvent> = Object.create(null)
  for (const name of Object.keys(commands)) {
    const event = new Operation(name, "command")
    events[name] = event
    registered.set(event, (...args: never[]) => command(name, ...args as Parameters<Commands[string]>))
  }
  for (const name of Object.keys(queries)) {
    const event = new Operation(name, "query")
    events[name] = event
    registered.set(event, (...args: never[]) => query(name, ...args as Parameters<Queries[string]>))
  }
  function invoke<K extends string, H extends Handler>(event: Operation<K, H>, ...args: Parameters<H>): ReturnType<H> {
    const handler = registered.get(event)
    if (!handler) throw new Error(`Unregistered application operation: ${event.type}`)
    return handler(...args as never[]) as ReturnType<H>
  }
  return { invoke, Events: Object.freeze(events) as Catalog<Commands> & Catalog<Queries> }
}
