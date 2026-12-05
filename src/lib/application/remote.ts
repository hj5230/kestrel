// Typed remote operation contracts at the sidecar boundary.
import type { RemoteStatus } from "@shared/protocol"
import { wire, empty } from "./wire"

export const remoteQueries = {
  "remote.status": empty<RemoteStatus>("remote.status"),
}

export const remoteCommands = {
  "remote.configure": wire<{ enabled?: boolean; port?: number }, RemoteStatus>("remote.configure"),
  "remote.pairingStart": empty<RemoteStatus>("remote.pairingStart"),
  "remote.pairingCancel": empty<RemoteStatus>("remote.pairingCancel"),
  "remote.revoke": wire<{ id: string }, RemoteStatus>("remote.revoke"),
  "remote.tailscaleInstall": empty<true>("remote.tailscaleInstall"),
  "remote.tailscaleOpen": empty<RemoteStatus>("remote.tailscaleOpen"),
  "remote.tailscaleConnect": empty<{ authUrl: string | null; status: RemoteStatus }>("remote.tailscaleConnect"),
  "remote.stayAwake": wire<{ on: boolean }, RemoteStatus>("remote.stayAwake"),
  "remote.resetCertificate": empty<RemoteStatus>("remote.resetCertificate"),
}
