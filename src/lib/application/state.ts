// Reactive read models for views. Commands and backend events own state writes.
import type { ReadonlySignal } from "@preact/signals"
import * as state from "../store"
import * as conn from "../connection-state"
import { feedbackPrefs as feedback } from "../feedback"
import { updateStatus as updates } from "../update"
export type { DetailState } from "../store"
export { draftKeyForHost, enabledModels, findModel, providerName } from "../store"
export { phoneUpdate, restartBlocked, updateReady } from "../update"

const read = <T>(source: ReadonlySignal<T>): ReadonlySignal<T> => source
export const detailSignal = (id: string) => read(state.detailSignal(id))
export const feedbackPrefs = read(feedback)
export const updateStatus = read(updates)
export const addingMac = read(state.addingMac)
export const appInfo = read(state.appInfo)
export const backRoute = read(state.backRoute)
export const bootError = read(state.bootError)
export const connected = read(state.connected)
export const connectionPhase = read(conn.connectionPhase)
export const connectionRoute = read(conn.connectionRoute)
export const visibleDisconnected = read(conn.visibleDisconnected)
export const networkOnline = read(conn.networkOnline)
export const reprobing = read(conn.reprobing)
export const resyncEpoch = read(conn.resyncEpoch)
export const mergeJobs = read(state.mergeJobs)
export const deviceRevoked = read(state.deviceRevoked)
export const mcpServers = read(state.mcpServers)
export const memoryRev = read(state.memoryRev)
export const routinesRev = read(state.routinesRev)
export const models = read(state.models)
export const pairedMac = read(state.pairedMac)
export const pairedMacs = read(state.pairedMacs)
export const paletteOpen = read(state.paletteOpen)
export const providers = read(state.providers)
export const remoteStatus = read(state.remoteStatus)
export const route = read(state.route)
export const sessions = read(state.sessions)
export const settings = read(state.settings)
export const unseen = read(state.unseen)
