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

export interface McpController {
  snapshot(directory?: string): SnapshotOutput | undefined
  loading(): boolean
  busyServer(name: string): boolean
  error(): string | undefined
  refresh(directory?: string, sessionID?: string): Promise<SnapshotOutput | undefined>
  toggleServer(input: {
    directory: string
    name: string
    enabled: boolean
    persist: boolean
    scope?: "project" | "global"
    config?: McpServerConfigDto
  }): Promise<void>
  toggleChatMute(input: {
    directory: string
    sessionID: string
    name: string
    muted: boolean
  }): Promise<void>
  attachCatalogServer(input: {
    directory: string
    entry: CatalogServerDto
    persist: boolean
    enable: boolean
    scope?: "project" | "global"
  }): Promise<void>
  applyPreset(input: {
    directory: string
    servers: string[]
    persist: boolean
    enable: boolean
  }): Promise<void>
  upsertConfigServer(input: {
    directory?: string
    scope: "project" | "global"
    name: string
    config: McpServerConfigDto
    alsoSaveToCatalog?: boolean
    description?: string
    tags?: string[]
  }): Promise<void>
  removeConfigServer(input: {
    directory?: string
    scope: "project" | "global"
    name: string
  }): Promise<void>
  upsertCatalogServer(input: {
    name: string
    description?: string
    tags?: string[]
    config: McpServerConfigDto
  }): Promise<void>
  removeCatalogServer(name: string): Promise<void>
  defaultDirectory(): string | undefined
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message
  }
  return String(err)
}

export function createMcpController(ctx: McpSetupCtx): McpController {
  const [snapshots, setSnapshots] = createStore<Record<string, SnapshotOutput>>({})
  const [lastDir, setLastDir] = createSignal<string | undefined>(undefined)
  const [loading, setLoading] = createSignal(false)
  const [busyMap, setBusyMap] = createStore<Record<string, boolean>>({})
  const [error, setError] = createSignal<string | undefined>(undefined)

  const getLocationOptions = (directory?: string) =>
    directory ? { location: { directory } } : undefined

  const refresh = async (directory?: string, sessionID?: string): Promise<SnapshotOutput | undefined> => {
    setLoading(true)
    try {
      const targetDir = directory ?? ctx.sessions.current()?.directory
      const targetSession = sessionID ?? ctx.sessions.current()?.id
      const rpc = ctx.client.rpc(McpControl)
      const raw = await rpc.snapshot(
        {
          ...(targetDir ? { directory: targetDir } : {}),
          ...(targetSession ? { sessionID: targetSession } : {}),
        },
        getLocationOptions(targetDir),
      )
      const snap = raw as unknown as SnapshotOutput
      setSnapshots(snap.directory, snap)
      setLastDir(snap.directory)
      setError(undefined)
      return snap
    } catch (err) {
      setError(errorMessage(err))
      return undefined
    } finally {
      setLoading(false)
    }
  }

  const withBusy = async (name: string, fn: () => Promise<void>) => {
    setBusyMap(name, true)
    try {
      await fn()
    } catch (err) {
      const msg = errorMessage(err)
      ctx.toast.show({
        variant: "error",
        title: `MCP action failed (${name})`,
        description: msg,
      })
      throw err
    } finally {
      setBusyMap(name, false)
    }
  }

  const toggleServer: McpController["toggleServer"] = async ({
    directory,
    name,
    enabled,
    persist,
    scope = "project",
    config,
  }) => {
    await withBusy(name, async () => {
      if (persist) {
        await ctx.client.rpc(McpControl).persistServerToggle(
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
        await ctx.client.experimental.mcp.connect({
          server: name,
          location: { directory },
        })
      } else {
        await ctx.client.experimental.mcp.disconnect({
          server: name,
          location: { directory },
        })
      }

      await refresh(directory, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "success",
        title: enabled ? `Connected ${name}` : `Disconnected ${name}`,
        description: persist
          ? `Saved to ${scope} opencode.jsonc`
          : "Runtime only (opencode.jsonc unchanged)",
        duration: 3000,
      })
    })
  }

  const toggleChatMute: McpController["toggleChatMute"] = async ({
    directory,
    sessionID,
    name,
    muted,
  }) => {
    await withBusy(name, async () => {
      await ctx.client.rpc(McpControl).setChatMute(
        { sessionID, name, muted },
        getLocationOptions(directory),
      )
      await refresh(directory, sessionID)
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
    directory,
    entry,
    persist,
    enable,
    scope = "project",
  }) => {
    await withBusy(entry.name, async () => {
      const serverConfig: McpServerConfigDto = {
        ...entry.config,
        disabled: !enable,
      }

      if (persist) {
        await ctx.client.rpc(McpControl).upsertConfigServer(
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
        await ctx.client.experimental.mcp.add({
          server: entry.name,
          location: { directory },
          config: serverConfig as Parameters<typeof ctx.client.experimental.mcp.add>[0]["config"],
        })
      }

      await refresh(directory, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "success",
        title: `Attached ${entry.name}`,
        description: persist
          ? `Added to ${scope} opencode.jsonc${enable ? " and connected" : ""}`
          : "Connected at runtime for this project",
      })
    })
  }

  const applyPreset: McpController["applyPreset"] = async ({
    directory,
    servers,
    persist,
    enable,
  }) => {
    setLoading(true)
    try {
      const currentSnap = snapshots[directory] ?? (await refresh(directory))
      if (persist) {
        await ctx.client.rpc(McpControl).applyPreset(
          { directory, servers, persist: true, enable },
          getLocationOptions(directory),
        )
      }
      if (enable && currentSnap) {
        const catalogByName = new Map(currentSnap.catalog.map((c) => [c.name, c]))
        for (const name of servers) {
          const item = catalogByName.get(name)
          if (!item) continue
          await ctx.client.experimental.mcp
            .add({
              server: name,
              location: { directory },
              config: { ...item.config, disabled: false } as Parameters<
                typeof ctx.client.experimental.mcp.add
              >[0]["config"],
            })
            .catch(() => {})
        }
      }
      await refresh(directory, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "success",
        title: `Applied preset (${servers.length} servers)`,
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

  const upsertConfigServer: McpController["upsertConfigServer"] = async (input) => {
    const dir = input.directory ?? ctx.sessions.current()?.directory ?? lastDir()
    await withBusy(input.name, async () => {
      await ctx.client.rpc(McpControl).upsertConfigServer(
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
      await refresh(dir, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "success",
        title: `Saved ${input.name}`,
        description: `Written to ${input.scope} opencode.jsonc`,
      })
    })
  }

  const removeConfigServer: McpController["removeConfigServer"] = async (input) => {
    const dir = input.directory ?? ctx.sessions.current()?.directory ?? lastDir()
    await withBusy(input.name, async () => {
      await ctx.client.rpc(McpControl).removeConfigServer(
        {
          ...(dir ? { directory: dir } : {}),
          scope: input.scope,
          name: input.name,
        },
        getLocationOptions(dir),
      )
      await refresh(dir, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "default",
        title: `Removed ${input.name}`,
        description: `Deleted from ${input.scope} opencode.jsonc`,
      })
    })
  }

  const upsertCatalogServer: McpController["upsertCatalogServer"] = async (input) => {
    const dir = ctx.sessions.current()?.directory ?? lastDir()
    await withBusy(input.name, async () => {
      await ctx.client.rpc(McpControl).upsertCatalogServer(
        {
          name: input.name,
          ...(input.description ? { description: input.description } : {}),
          ...(input.tags ? { tags: input.tags } : {}),
          config: input.config as unknown as Record<string, unknown>,
        },
        getLocationOptions(dir),
      )
      await refresh(dir, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "success",
        title: `Catalog updated: ${input.name}`,
      })
    })
  }

  const removeCatalogServer: McpController["removeCatalogServer"] = async (name) => {
    const dir = ctx.sessions.current()?.directory ?? lastDir()
    await withBusy(name, async () => {
      await ctx.client.rpc(McpControl).removeCatalogServer({ name }, getLocationOptions(dir))
      await refresh(dir, ctx.sessions.current()?.id)
      ctx.toast.show({
        variant: "default",
        title: `Removed ${name} from catalog`,
      })
    })
  }

  return {
    snapshot: (directory?: string) => {
      const key = directory ?? ctx.sessions.current()?.directory ?? lastDir()
      return key ? snapshots[key] : undefined
    },
    loading,
    busyServer: (name: string) => busyMap[name] === true,
    error,
    refresh,
    toggleServer,
    toggleChatMute,
    attachCatalogServer,
    applyPreset,
    upsertConfigServer,
    removeConfigServer,
    upsertCatalogServer,
    removeCatalogServer,
    defaultDirectory: () => ctx.sessions.current()?.directory ?? lastDir(),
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
