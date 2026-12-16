import os from "node:os"
import { Plugin } from "@opencode/plugin"
import {
  describeServerTarget,
  discoverConfigHierarchy,
  getCatalogPath,
  getGlobalConfigPath,
  normalizeServerName,
  readCatalog,
  removeServerFromJsonc,
  resolvePortablePaths,
  resolveProjectConfigPath,
  sanitizeServerConfig,
  setServerInJsonc,
  writeCatalog,
} from "./config-store.js"
import {
  McpControl,
  type CatalogServerDto,
  type McpServerConfigDto,
  type McpServerStatusKind,
  type ServerItemDto,
  type SnapshotOutput,
} from "./rpc.js"

const CHAT_MUTE_PREFIX = "chat-muted/"

function chatMuteStorageKey(sessionID: string): string {
  return `${CHAT_MUTE_PREFIX}${sessionID}`
}

async function readMutedForSession(
  ctx: Parameters<Plugin.Plugin["setup"]>[0],
  sessionID: string | undefined,
): Promise<string[]> {
  if (!sessionID) return []
  const raw = await ctx.storage.get(chatMuteStorageKey(sessionID))
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === "string")
}

async function applyChatMutePermissions(
  ctx: Parameters<Plugin.Plugin["setup"]>[0],
  sessionID: string,
  mutedServers: string[],
  previousMuted: string[],
): Promise<void> {
  const managedActions = new Set<string>(
    [...mutedServers, ...previousMuted].map((name) => `${normalizeServerName(name)}_*`),
  )

  let existingPermissions: ReadonlyArray<{
    readonly action: string
    readonly resource: string
    readonly effect: "allow" | "deny" | "ask"
  }> = []

  try {
    const session = await ctx.session.get({ sessionID })
    const rawPerms = (session as unknown as {
      permissions?: ReadonlyArray<{
        action: string
        resource: string
        effect: "allow" | "deny" | "ask"
      }>
    }).permissions
    if (Array.isArray(rawPerms)) {
      existingPermissions = rawPerms
    }
  } catch {
    // Session may not expose permissions yet; proceed with managed rules.
  }

  const preserved = existingPermissions.filter(
    (rule) => !(rule.effect === "deny" && rule.resource === "*" && managedActions.has(rule.action)),
  )

  const muteRules = mutedServers.map((name) => ({
    action: `${normalizeServerName(name)}_*`,
    resource: "*",
    effect: "deny" as const,
  }))

  await ctx.session.update({
    sessionID,
    permissions: [...preserved, ...muteRules],
  })
}

export default Plugin.define({
  id: "mcp-control",
  async setup(ctx) {
    const controller = new AbortController()

    const countToolsByServer = async (serverNames: string[]): Promise<Map<string, number>> => {
      const counts = new Map<string, number>()
      try {
        const tools = await ctx.tool.list()
        const normalizedMap = new Map<string, string>()
        for (const name of serverNames) {
          normalizedMap.set(normalizeServerName(name), name)
        }
        for (const tool of tools) {
          const toolRecord = tool as unknown as {
            id?: string
            options?: { namespace?: string }
          }
          const ns = toolRecord.options?.namespace
          if (typeof ns === "string" && normalizedMap.has(ns)) {
            const serverName = normalizedMap.get(ns)!
            counts.set(serverName, (counts.get(serverName) ?? 0) + 1)
            continue
          }
          const id = toolRecord.id ?? ""
          for (const [norm, serverName] of normalizedMap.entries()) {
            if (id.startsWith(`${norm}_`)) {
              counts.set(serverName, (counts.get(serverName) ?? 0) + 1)
              break
            }
          }
        }
      } catch {
        // Tool list may be temporarily unavailable while reloading.
      }
      return counts
    }

    const registration = await ctx.rpc.register(McpControl, {
      snapshot: async (rawInput, call) => {
        try {
          const input = (rawInput ?? {}) as { directory?: string; sessionID?: string }
          const directory = input.directory?.trim() || ctx.location.directory
          const globalConfigPath = getGlobalConfigPath()
          const projectConfigPath = resolveProjectConfigPath(directory)
          const catalogPath = getCatalogPath()

          const [mcpList, hierarchy, catalogFile, mutedInChat] = await Promise.all([
            ctx.mcp.list({ location: { directory } }),
            discoverConfigHierarchy(directory),
            readCatalog(),
            readMutedForSession(ctx, input.sessionID),
          ])

          const mutedSet = new Set(mutedInChat)
          const liveServers = mcpList.data ?? []
          const allServerNames = new Set<string>([
            ...liveServers.map((s) => s.name),
            ...hierarchy.effectiveServers.keys(),
          ])

          const toolCounts = await countToolsByServer([...allServerNames])
          const liveByName = new Map(liveServers.map((s) => [s.name, s]))

          const servers: ServerItemDto[] = [...allServerNames]
            .sort((a, b) => a.localeCompare(b))
            .map((name) => {
              const live = liveByName.get(name)
              const discovered = hierarchy.effectiveServers.get(name)
              const statusObj = live?.status as
                | { status: McpServerStatusKind; error?: string }
                | undefined
              const status: McpServerStatusKind = statusObj?.status ?? (discovered?.config.disabled ? "disabled" : "disabled")
              const error = typeof statusObj?.error === "string" ? statusObj.error : undefined
              const source =
                discovered?.scope ??
                (name === "opencode_console" ? "console" : "runtime")

              return {
                name,
                title: live?.title,
                status,
                error,
                integrationID: live?.integrationID,
                type: discovered?.config.type ?? "unknown",
                target: describeServerTarget(discovered?.config),
                configDisabled: discovered?.config.disabled === true,
                source,
                sourcePath: discovered?.sourcePath,
                chatMuted: mutedSet.has(name),
                toolCount: toolCounts.get(name) ?? 0,
                codemode: discovered?.config.codemode !== false,
                config: discovered?.config,
              }
            })

          const globalServers: ServerItemDto[] = [...hierarchy.globalServers.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, discovered]) => {
              const live = liveByName.get(name)
              const statusObj = live?.status as
                | { status: McpServerStatusKind; error?: string }
                | undefined
              return {
                name,
                title: live?.title,
                status: statusObj?.status ?? (discovered.config.disabled ? "disabled" : "disabled"),
                error: typeof statusObj?.error === "string" ? statusObj.error : undefined,
                integrationID: live?.integrationID,
                type: discovered.config.type,
                target: describeServerTarget(discovered.config),
                configDisabled: discovered.config.disabled === true,
                source: "global",
                sourcePath: discovered.sourcePath,
                chatMuted: mutedSet.has(name),
                toolCount: toolCounts.get(name) ?? 0,
                codemode: discovered.config.codemode !== false,
                config: discovered.config,
              }
            })

          const catalog: CatalogServerDto[] = Object.entries(catalogFile.servers)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, entry]) => ({
              name,
              description: entry.description ?? "",
              tags: Array.isArray(entry.tags) ? entry.tags : [],
              type: entry.config.type,
              target: describeServerTarget(entry.config),
              attached: allServerNames.has(name),
              config: resolvePortablePaths(entry.config),
            }))

          const output: SnapshotOutput = {
            host: { hostname: os.hostname(), home: os.homedir(), platform: process.platform },
            directory,
            globalConfigPath,
            projectConfigPath,
            catalogPath,
            configSources: hierarchy.sources,
            servers,
            globalServers,
            catalog,
            presets: catalogFile.presets,
            ...(input.sessionID ? { sessionID: input.sessionID } : {}),
            mutedInChat,
          }

          return JSON.parse(JSON.stringify(output)) as Record<string, unknown>
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      setChatMute: async (rawInput, call) => {
        try {
          const { sessionID, name, muted } = rawInput as {
            sessionID: string
            name: string
            muted: boolean
          }
          const previous = await readMutedForSession(ctx, sessionID)
          const nextSet = new Set(previous)
          if (muted) nextSet.add(name)
          else nextSet.delete(name)

          const nextList = [...nextSet].sort((a, b) => a.localeCompare(b))
          await applyChatMutePermissions(ctx, sessionID, nextList, previous)
          await ctx.storage.set(chatMuteStorageKey(sessionID), nextList)
          await registration.events.emit("changed", {
            reason: "chat-mute",
            server: name,
            directory: ctx.location.directory,
          })

          return { sessionID, mutedInChat: nextList }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      persistServerToggle: async (rawInput, call) => {
        try {
          const input = rawInput as {
            directory?: string
            scope: "project" | "global"
            name: string
            enabled: boolean
            config?: Record<string, unknown>
          }
          const directory = input.directory?.trim() || ctx.location.directory
          const configPath =
            input.scope === "global"
              ? getGlobalConfigPath()
              : resolveProjectConfigPath(directory)

          let baseConfig: McpServerConfigDto | undefined
          if (input.config) {
            baseConfig = sanitizeServerConfig(input.config)
          } else {
            const hierarchy = await discoverConfigHierarchy(directory)
            baseConfig = hierarchy.effectiveServers.get(input.name)?.config
            if (!baseConfig) {
              const catalog = await readCatalog()
              const entry = catalog.servers[input.name]?.config
              baseConfig = entry ? resolvePortablePaths(entry) : undefined
            }
          }

          if (!baseConfig) {
            throw new Error(
              `No configuration definition found for '${input.name}'. Add it to the catalog or configure its URL/command first.`,
            )
          }

          const updatedConfig: McpServerConfigDto = {
            ...baseConfig,
            disabled: !input.enabled,
          }

          await setServerInJsonc(configPath, input.name, updatedConfig)
          await registration.events.emit("changed", {
            reason: "config-toggle",
            server: input.name,
            directory,
          })

          return { configPath, name: input.name, enabled: input.enabled }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      upsertConfigServer: async (rawInput, call) => {
        try {
          const input = rawInput as {
            directory?: string
            scope: "project" | "global"
            name: string
            config: Record<string, unknown>
            alsoSaveToCatalog?: boolean
            description?: string
            tags?: string[]
          }
          const name = input.name.trim()
          if (!name) throw new Error("Server name is required")
          const directory = input.directory?.trim() || ctx.location.directory
          const config = sanitizeServerConfig(input.config)
          const configPath =
            input.scope === "global"
              ? getGlobalConfigPath()
              : resolveProjectConfigPath(directory)

          await setServerInJsonc(configPath, name, config)

          if (input.alsoSaveToCatalog) {
            const catalog = await readCatalog()
            const { disabled: _unused, ...catalogConfig } = config
            catalog.servers[name] = {
              description: input.description?.trim() || catalog.servers[name]?.description || "",
              tags: input.tags ?? catalog.servers[name]?.tags ?? [],
              config: catalogConfig,
            }
            await writeCatalog(catalog)
          }

          await registration.events.emit("changed", {
            reason: "config-upsert",
            server: name,
            directory,
          })

          return { configPath, name }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      removeConfigServer: async (rawInput, call) => {
        try {
          const input = rawInput as {
            directory?: string
            scope: "project" | "global"
            name: string
          }
          const directory = input.directory?.trim() || ctx.location.directory
          const configPath =
            input.scope === "global"
              ? getGlobalConfigPath()
              : resolveProjectConfigPath(directory)

          await removeServerFromJsonc(configPath, input.name)
          await registration.events.emit("changed", {
            reason: "config-remove",
            server: input.name,
            directory,
          })

          return { configPath, name: input.name }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      upsertCatalogServer: async (rawInput, call) => {
        try {
          const input = rawInput as {
            name: string
            description?: string
            tags?: string[]
            config: Record<string, unknown>
          }
          const name = input.name.trim()
          if (!name) throw new Error("Server name is required")
          const sanitized = sanitizeServerConfig(input.config)
          const { disabled: _unused, ...catalogConfig } = sanitized
          const catalog = await readCatalog()
          catalog.servers[name] = {
            description: input.description?.trim() ?? "",
            tags: Array.isArray(input.tags)
              ? input.tags.map((t) => t.trim()).filter(Boolean)
              : [],
            config: catalogConfig,
          }
          const catalogPath = await writeCatalog(catalog)
          await registration.events.emit("changed", {
            reason: "catalog-upsert",
            server: name,
            directory: ctx.location.directory,
          })
          return { name, catalogPath }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      removeCatalogServer: async (rawInput, call) => {
        try {
          const input = rawInput as { name: string }
          const catalog = await readCatalog()
          delete catalog.servers[input.name]
          const catalogPath = await writeCatalog(catalog)
          await registration.events.emit("changed", {
            reason: "catalog-remove",
            server: input.name,
            directory: ctx.location.directory,
          })
          return { name: input.name, catalogPath }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },

      applyPreset: async (rawInput, call) => {
        try {
          const input = rawInput as {
            directory?: string
            servers: string[]
            persist: boolean
            enable: boolean
          }
          const directory = input.directory?.trim() || ctx.location.directory
          const catalog = await readCatalog()
          const applied: string[] = []
          let configPath: string | undefined

          if (input.persist) {
            configPath = resolveProjectConfigPath(directory)
            for (const name of input.servers) {
              const entry = catalog.servers[name]
              if (!entry) continue
              await setServerInJsonc(configPath, name, {
                ...resolvePortablePaths(entry.config),
                disabled: !input.enable,
              })
              applied.push(name)
            }
          }

          await registration.events.emit("changed", {
            reason: "preset-applied",
            directory,
          })

          return configPath ? { applied, configPath } : { applied }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return call.error("failed", message, { message })
        }
      },
    })

    // Forward live MCP and config events to Desktop GUI windows
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["mcp.status.changed", "mcp.resources.changed", "config.updated"],
          signal: controller.signal,
        })) {
          if (controller.signal.aborted) break
          const eventData = (event as { data?: { server?: string } }).data
          await registration.events
            .emit("changed", {
              reason: event.type,
              ...(typeof eventData?.server === "string" ? { server: eventData.server } : {}),
              directory: ctx.location.directory,
            })
            .catch(() => {})
        }
      } catch {
        // Ignore abort / shutdown errors.
      }
    })()

    return async () => {
      controller.abort()
      await registration.dispose()
    }
  },
})
