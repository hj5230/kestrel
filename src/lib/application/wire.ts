// Bind the serialized method once at registration, not at the UI call site.
import { rpc } from "../api"

export function wire<Input, Result>(method: string) {
  return (input: Input): Promise<Result> => rpc<Result>(method, input)
}

export function empty<Result>(method: string) {
  return (): Promise<Result> => rpc<Result>(method)
}
