import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import type { Plugin } from "@opencode/plugin/gui"
import {
  McpControl,
  type CatalogServerDto,
  type McpServerConfigDto,
  type ServerItemDto,
  type SnapshotOutput,
} from "../rpc"
import type { definition } from "./definition"

export type McpSetupCtx = Parameters<Plugin.Setup<typeof definition>>[0]

/** Desktop host key of the app's own background server. */
export const SIDECAR = "sidecar"

/**
 * Every operation targets one OpenCode server (host key from ctx.servers) plus a
 * directory on that server. `server` defaults to the controller's active server.
 */
interface ServerScoped {
  server?: string
}

export function snapshotKey(server: string, directory: string): string {
  return `${server}\n${directory}`
}

export interface McpController {
  snapshot(directory?: string, server?: string): SnapshotOutput | undefined
  loading(): boolean
  busyServer(name: string, server?: string): boolean
  error(): string | undefined
  refresh(directory?: string, sessionID?: string, server?: string): Promise<SnapshotOutput | undefined>
  /** Display name for a server host key ("This Mac", "DOGEJO", …). */
  serverLabel(server?: string): string
  /** True when the server lives on another machine, so local reveal/open makes no sense. */
  isRemote(server?: string): boolean
  activeServer(): string
  toggleServer(input: ServerScoped & {
    directory: string
    name: string
    enabled: boolean
    persist: boolean
    scope?: "project" | "global"
    config?: McpServerConfigDto
  }): Promise<void>
  toggleChatMute(input: ServerScoped & {
    directory: string
    sessionID: string
    name: string
    muted: boolean
  }): Promise<void>
  attachCatalogServer(input: ServerScoped & {
    directory: string
    entry: CatalogServerDto
    persist: boolean
    enable: boolean
    scope?: "project" | "global"
  }): Promise<void>
  applyPreset(input: ServerScoped & {
    directory: string
    servers: string[]
    persist: boolean
    enable: boolean
  }): Promise<void>
  upsertConfigServer(input: ServerScoped & {
    directory?: string
    scope: "project" | "global"
    name: string
    config: McpServerConfigDto
    alsoSaveToCatalog?: boolean
    description?: string
    tags?: string[]
  }): Promise<void>
  removeConfigServer(input: ServerScoped & {
    directory?: string
    scope: "project" | "global"
    name: string
  }): Promise<void>
  upsertCatalogServer(input: ServerScoped & {
    name: string
    description?: string
    tags?: string[]
    config: McpServerConfigDto
  }): Promise<void>
  removeCatalogServer(name: string, server?: string): Promise<void>
  defaultDirectory(): string | undefined
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message
  }
  return String(err)
}

type ServerLiveStatus = { status: ServerItemDto["status"]; error?: string }

export function createMcpController(
  ctx: McpSetupCtx,
  activeServer: () => string = () => ctx.sessions.current()?.server.id ?? SIDECAR,
): McpController {
  const [snapshots, setSnapshots] = createStore<Record<string, SnapshotOutput>>({})
  const [lastTarget, setLastTarget] = createSignal<{ server: string; directory: string } | undefined>(
    undefined,
  )
  const [loading, setLoading] = createSignal(false)
  const [busyMap, setBusyMap] = createStore<Record<string, boolean>>({})
  const [error, setError] = createSignal<string | undefined>(undefined)

  const resolveServer = (server?: string) => server ?? activeServer()

  // Read the live ServerRef each call: a restarted server gets a new client under the same id.
  const clientFor = (server: string) => {
    const ref = ctx.servers.get(server)
    if (ref) return ref.client
    if (server === SIDECAR) return ctx.client
    throw new Error(`OpenCode server "${server}" is not connected in this window`)
  }

  const serverLabel = (server?: string) => {
    const id = resolveServer(server)
    const ref = ctx.servers.get(id)
    if (!ref || ref.builtin) return "This Mac"
    return ref.name || ref.url || id
  }

  const isRemote = (server?: string) => {
    const ref = ctx.servers.get(resolveServer(server))
    return !!ref && !ref.builtin && !ref.local
  }

  const busyKey = (server: string, name: string) => `${server}\n${name}`

  const getLocationOptions = (directory?: string) =>
    directory ? { location: { directory } } : undefined

  const ensureWritable = (server: string, directory?: string) => {
    const key = directory ? snapshotKey(server, directory) : undefined
    const snap = key ? snapshots[key] : undefined
    if (snap?.readOnly) {
      throw new Error(
        snap.readOnlyReason ??
          `opencode-mcp-control is not installed on ${serverLabel(server)}; config edits are unavailable there.`,
      )
    }
  }

  /**
   * Live-only snapshot built from core APIs, for servers that don't run this
   * plugin's server part. Status and runtime connect/disconnect still work.
   */
  const fallbackSnapshot = async (
    server: string,
    directory: string | undefined,
    cause: unknown,
  ): Promise<SnapshotOutput> => {
    const client = clientFor(server)
    const list = await client.mcp.list(getLocationOptions(directory))
    const resolvedDir = directory ?? list.location?.directory ?? ""
    return {
      server,
      readOnly: true,
      readOnlyReason: `Install opencode-mcp-control in ${serverLabel(server)}'s global opencode.jsonc to edit config and catalog there (${errorMessage(cause)}).`,
      directory: resolvedDir,
      globalConfigPath: "",
      projectConfigPath: "",
      catalogPath: "",
      configSources: [],
      servers: (list.data ?? []).map((live) => {
        const status = live.status as unknown as ServerLiveStatus
        return {
          name: live.name,
          title: live.title,
          status: status.status,
          error: typeof status.error === "string" ? status.error : undefined,
          integrationID: live.integrationID,
          type: "unknown",
          target: "",
          configDisabled: false,
          source: live.name === "opencode_console" ? "console" : "runtime",
          chatMuted: false,
          toolCount: 0,
          codemode: true,
        }
      }),
      globalServers: [],
      catalog: [],
      presets: [],
      mutedInChat: [],
    }
  }

  const refresh = async (
    directory?: string,
    sessionID?: string,
    serverOverride?: string,
  ): Promise<SnapshotOutput | undefined> => {
    setLoading(true)
    const server = resolveServer(serverOverride)
    const current = ctx.sessions.current()
    const sameServerSession = current && current.server.id === server ? current : undefined
    const targetDir = directory ?? sameServerSession?.directory
    const targetSession = sessionID ?? sameServerSession?.id
    try {
      let snap: SnapshotOutput
      try {
        const raw = await clientFor(server)
          .rpc(McpControl)
          .snapshot(
            {
              ...(targetDir ? { directory: targetDir } : {}),
              ...(targetSession ? { sessionID: targetSession } : {}),
            },
            getLocationOptions(targetDir),
          )
        snap = { ...(raw as unknown as SnapshotOutput), server }
      } catch (rpcErr) {
        snap = await fallbackSnapshot(server, targetDir, rpcErr)
      }
      setSnapshots(snapshotKey(server, snap.directory), snap)
      setLastTarget({ server, directory: snap.directory })
      setError(undefined)
      return snap
    } catch (err) {
      setError(`${serverLabel(server)}: ${errorMessage(err)}`)
      return undefined
    } finally {
      setLoading(false)
    }
  }

  const withBusy = async (server: string, name: string, fn: () => Promise<void>) => {
    const key = busyKey(server, name)
    setBusyMap(key, true)
    try {
      await fn()
    } catch (err) {
      const msg = errorMessage(err)
      ctx.toast.show({
        variant: "error",
        title: `MCP action failed (${name} on ${serverLabel(server)})`,
        description: msg,
      })
      throw err
    } finally {
      setBusyMap(key, false)
    }
  }

  const sessionIdOn = (server: string) => {
    const current = ctx.sessions.current()
    return current && current.server.id === server ? current.id : undefined
  }

  const toggleServer: McpController["toggleServer"] = async ({
    server: serverIn,
    directory,
    name,
    enabled,
    persist,
    scope = "project",
    config,
  }) => {
    const server = resolveServer(serverIn)
    await withBusy(server, name, async () => {
      const client = clientFor(server)
      if (persist) {
        ensureWritable(server, directory)
        await client.rpc(McpControl).persistServerToggle(
          {
            directory,
            scope,
            name,
            enabled,
            ...(config ? { config: config as unknown as Record<string, unknown> } : {}),
          },
          getLocationOptions(directory),
        )
      }

      if (enabled) {
        await client.experimental.mcp.connect({ server: name, location: { directory } })
      } else {
        await client.experimental.mcp.disconnect({ server: name, location: { directory } })
      }

      await refresh(directory, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "success",
        title: `${enabled ? "Connected" : "Disconnected"} ${name} · ${serverLabel(server)}`,
        description: persist
          ? `Saved to ${scope} opencode.jsonc on ${serverLabel(server)}`
          : "Runtime only (opencode.jsonc unchanged)",
        duration: 3000,
      })
    })
  }

  const toggleChatMute: McpController["toggleChatMute"] = async ({
    server: serverIn,
    directory,
    sessionID,
    name,
    muted,
  }) => {
    const server = resolveServer(serverIn)
    await withBusy(server, name, async () => {
      ensureWritable(server, directory)
      await clientFor(server)
        .rpc(McpControl)
        .setChatMute({ sessionID, name, muted }, getLocationOptions(directory))
      await refresh(directory, sessionID, server)
      ctx.toast.show({
        variant: "default",
        title: muted ? `Muted ${name} in this chat` : `Enabled ${name} in this chat`,
        description: muted
          ? "Tools & instructions hidden for this chat only"
          : "Tools & instructions restored for this chat",
        duration: 2800,
      })
    })
  }

  const attachCatalogServer: McpController["attachCatalogServer"] = async ({
    server: serverIn,
    directory,
    entry,
    persist,
    enable,
    scope = "project",
  }) => {
    const server = resolveServer(serverIn)
    await withBusy(server, entry.name, async () => {
      const client = clientFor(server)
      const serverConfig: McpServerConfigDto = {
        ...entry.config,
        disabled: !enable,
      }

      if (persist) {
        ensureWritable(server, directory)
        await client.rpc(McpControl).upsertConfigServer(
          {
            directory,
            scope,
            name: entry.name,
            config: serverConfig as unknown as Record<string, unknown>,
          },
          getLocationOptions(directory),
        )
      }

      if (enable) {
        await client.experimental.mcp.add({
          server: entry.name,
          location: { directory },
          config: serverConfig as Parameters<typeof client.experimental.mcp.add>[0]["config"],
        })
      }

      await refresh(directory, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "success",
        title: `Attached ${entry.name} · ${serverLabel(server)}`,
        description: persist
          ? `Added to ${scope} opencode.jsonc${enable ? " and connected" : ""}`
          : "Connected at runtime for this project",
      })
    })
  }

  const applyPreset: McpController["applyPreset"] = async ({
    server: serverIn,
    directory,
    servers,
    persist,
    enable,
  }) => {
    const server = resolveServer(serverIn)
    setLoading(true)
    try {
      const client = clientFor(server)
      const currentSnap =
        snapshots[snapshotKey(server, directory)] ?? (await refresh(directory, undefined, server))
      if (persist) {
        ensureWritable(server, directory)
        await client
          .rpc(McpControl)
          .applyPreset({ directory, servers, persist: true, enable }, getLocationOptions(directory))
      }
      if (enable && currentSnap) {
        const catalogByName = new Map(currentSnap.catalog.map((c) => [c.name, c]))
        for (const name of servers) {
          const item = catalogByName.get(name)
          if (!item) continue
          await client.experimental.mcp
            .add({
              server: name,
              location: { directory },
              config: { ...item.config, disabled: false } as Parameters<
                typeof client.experimental.mcp.add
              >[0]["config"],
            })
            .catch(() => {})
        }
      }
      await refresh(directory, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "success",
        title: `Applied preset (${servers.length} servers) · ${serverLabel(server)}`,
        description: persist ? "Saved to project opencode.jsonc" : "Attached at runtime",
      })
    } catch (err) {
      ctx.toast.show({
        variant: "error",
        title: "Failed to apply preset",
        description: errorMessage(err),
      })
    } finally {
      setLoading(false)
    }
  }

  const fallbackDir = (server: string) => {
    const current = ctx.sessions.current()
    if (current && current.server.id === server) return current.directory
    const last = lastTarget()
    return last && last.server === server ? last.directory : undefined
  }

  const upsertConfigServer: McpController["upsertConfigServer"] = async (input) => {
    const server = resolveServer(input.server)
    const dir = input.directory ?? fallbackDir(server)
    await withBusy(server, input.name, async () => {
      ensureWritable(server, dir)
      await clientFor(server)
        .rpc(McpControl)
        .upsertConfigServer(
          {
            ...(dir ? { directory: dir } : {}),
            scope: input.scope,
            name: input.name,
            config: input.config as unknown as Record<string, unknown>,
            ...(input.alsoSaveToCatalog !== undefined
              ? { alsoSaveToCatalog: input.alsoSaveToCatalog }
              : {}),
            ...(input.description ? { description: input.description } : {}),
            ...(input.tags ? { tags: input.tags } : {}),
          },
          getLocationOptions(dir),
        )
      await refresh(dir, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "success",
        title: `Saved ${input.name}`,
        description: `Written to ${input.scope} opencode.jsonc on ${serverLabel(server)}`,
      })
    })
  }

  const removeConfigServer: McpController["removeConfigServer"] = async (input) => {
    const server = resolveServer(input.server)
    const dir = input.directory ?? fallbackDir(server)
    await withBusy(server, input.name, async () => {
      ensureWritable(server, dir)
      await clientFor(server)
        .rpc(McpControl)
        .removeConfigServer(
          {
            ...(dir ? { directory: dir } : {}),
            scope: input.scope,
            name: input.name,
          },
          getLocationOptions(dir),
        )
      await refresh(dir, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "default",
        title: `Removed ${input.name}`,
        description: `Deleted from ${input.scope} opencode.jsonc on ${serverLabel(server)}`,
      })
    })
  }

  const upsertCatalogServer: McpController["upsertCatalogServer"] = async (input) => {
    const server = resolveServer(input.server)
    const dir = fallbackDir(server)
    await withBusy(server, input.name, async () => {
      ensureWritable(server, dir)
      await clientFor(server)
        .rpc(McpControl)
        .upsertCatalogServer(
          {
            name: input.name,
            ...(input.description ? { description: input.description } : {}),
            ...(input.tags ? { tags: input.tags } : {}),
            config: input.config as unknown as Record<string, unknown>,
          },
          getLocationOptions(dir),
        )
      await refresh(dir, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "success",
        title: `Catalog updated on ${serverLabel(server)}: ${input.name}`,
      })
    })
  }

  const removeCatalogServer: McpController["removeCatalogServer"] = async (name, serverIn) => {
    const server = resolveServer(serverIn)
    const dir = fallbackDir(server)
    await withBusy(server, name, async () => {
      ensureWritable(server, dir)
      await clientFor(server).rpc(McpControl).removeCatalogServer({ name }, getLocationOptions(dir))
      await refresh(dir, sessionIdOn(server), server)
      ctx.toast.show({
        variant: "default",
        title: `Removed ${name} from ${serverLabel(server)} catalog`,
      })
    })
  }

  return {
    snapshot: (directory?: string, serverIn?: string) => {
      const server = resolveServer(serverIn)
      const dir = directory ?? fallbackDir(server)
      return dir ? snapshots[snapshotKey(server, dir)] : undefined
    },
    loading,
    busyServer: (name: string, server?: string) =>
      busyMap[busyKey(resolveServer(server), name)] === true,
    error,
    refresh,
    serverLabel,
    isRemote,
    activeServer: () => resolveServer(),
    toggleServer,
    toggleChatMute,
    attachCatalogServer,
    applyPreset,
    upsertConfigServer,
    removeConfigServer,
    upsertCatalogServer,
    removeCatalogServer,
    defaultDirectory: () => fallbackDir(resolveServer()),
  }
}

export function summarizeServers(servers: readonly ServerItemDto[]) {
  let connected = 0
  let disabled = 0
  let pending = 0
  let needsAuth = 0
  let failed = 0
  let mutedInChat = 0

  for (const s of servers) {
    if (s.status === "connected") {
      connected += 1
      if (s.chatMuted) mutedInChat += 1
    } else if (s.status === "pending") {
      pending += 1
    } else if (s.status === "needs_auth") {
      needsAuth += 1
    } else if (s.status === "failed") {
      failed += 1
    } else {
      disabled += 1
    }
  }

  return {
    total: servers.length,
    connected,
    activeInChat: Math.max(0, connected - mutedInChat),
    disabled,
    pending,
    needsAuth,
    failed,
    mutedInChat,
  }
}

export function serverStatusRank(server: ServerItemDto): number {
  switch (server.status) {
    case "failed":
      return 0
    case "needs_auth":
      return 1
    case "pending":
      return 2
    case "connected":
      return server.source === "console" ? 4 : 3
    default:
      return 5
  }
}

export function sortServersByPriority(servers: readonly ServerItemDto[]): ServerItemDto[] {
  return [...servers].sort((a, b) => {
    const rankDiff = serverStatusRank(a) - serverStatusRank(b)
    if (rankDiff !== 0) return rankDiff
    return (a.title || a.name).localeCompare(b.title || b.name)
  })
}
