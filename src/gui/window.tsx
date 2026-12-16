import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import {
  Command,
  ComposerPill,
  createKeyed,
  MenuItem,
  Panel,
  SettingsPage,
  Slot,
  Style,
  TitlebarItem,
  type ComposerPillRow,
  type PanelTab,
  type Plugin,
} from "@opencode/plugin/gui"
import { McpControl } from "../rpc"
import { McpControlIpc } from "./contract"
import type { definition } from "./definition"
import { DraftMcpBar, type ProjectChoice } from "./draft-bar"
import { McpControlPanel } from "./panel"
import { openServerDialog } from "./server-dialog"
import { McpControlSettings } from "./settings"
import { createMcpController, SIDECAR, sortServersByPriority, summarizeServers } from "./state"
import css from "./styles.css?inline"

function formatProjectName(directory: string, name?: string, includeParent = false): string {
  if (name && name.trim()) return name.trim()
  const parts = directory.split("/").filter(Boolean)
  if (includeParent && parts.length >= 2) {
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`
  }
  return parts[parts.length - 1] || directory
}

function extractRouteDirectory(routePath: string): string | undefined {
  const qIdx = routePath.indexOf("?")
  if (qIdx < 0) return undefined
  try {
    const params = new URLSearchParams(routePath.slice(qIdx + 1))
    const dir = params.get("directory") ?? params.get("dir") ?? params.get("cwd")
    return dir && dir.startsWith("/") ? dir : undefined
  } catch {
    return undefined
  }
}

export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  // Tracks the server + project selected for new-chat / draft screens
  const [selectedDraft, setSelectedDraft] = createSignal<
    { server: string; directory: string } | undefined
  >(undefined)

  // The OpenCode server every action targets: the routed session's server (this Mac's
  // sidecar, DOGEJO, …), else the server picked on the draft bar, else the sidecar.
  const activeServer = createMemo<string>(() => {
    const session = ctx.sessions.current()
    if (session) return session.server.id
    const draft = selectedDraft()
    if (draft && ctx.servers.get(draft.server)) return draft.server
    return SIDECAR
  })

  const controller = createMcpController(ctx, activeServer)
  const panelKey = `${ctx.id}:main`

  // Inject styles while plugin is active
  ctx.add(Style, css)

  // Known projects across EVERY connected OpenCode server, most recently active first
  const projects = createMemo<ProjectChoice[]>(() => {
    type Raw = { server: string; serverLabel: string; directory: string; name?: string; at: number }
    const raw: Raw[] = []
    const serverIds = ctx.servers.list()
    for (const serverId of serverIds.includes(SIDECAR) ? serverIds : [SIDECAR, ...serverIds]) {
      const ref = ctx.servers.get(serverId)
      if (!ref) continue
      const seen = new Set<string>()
      for (const proj of ref.data?.project.list() ?? []) {
        const dir = proj.canonical
        if (!dir || seen.has(dir)) continue
        seen.add(dir)
        raw.push({
          server: serverId,
          serverLabel: controller.serverLabel(serverId),
          directory: dir,
          name: proj.name,
          at: proj.time?.active ?? proj.time?.updated ?? 0,
        })
      }
    }
    raw.sort((a, b) => b.at - a.at)
    const multiServer = new Set(raw.map((r) => r.server)).size > 1
    const baseNameCounts = new Map<string, number>()
    for (const r of raw) {
      const short = formatProjectName(r.directory, r.name, false)
      baseNameCounts.set(short, (baseNameCounts.get(short) ?? 0) + 1)
    }
    return raw.map((r) => {
      const short = formatProjectName(r.directory, r.name, false)
      const needsDisambiguation = (baseNameCounts.get(short) ?? 0) > 1
      return {
        server: r.server,
        serverLabel: multiServer ? r.serverLabel : undefined,
        directory: r.directory,
        label: formatProjectName(r.directory, r.name, needsDisambiguation),
      }
    })
  })

  // Remember the last active session target so opening a New Chat from it inherits its server + project
  createKeyed(
    () => {
      const session = ctx.sessions.current()
      return session ? `${session.server.id}\n${session.directory}` : undefined
    },
    (key) => {
      const [server, directory] = key.split("\n")
      setSelectedDraft({ server, directory })
    },
  )

  // Effective project directory (on activeServer) across existing chats and new-chat / draft screens
  const activeDirectory = createMemo<string | undefined>(() => {
    const session = ctx.sessions.current()
    if (session) return session.directory
    const server = activeServer()
    const draft = selectedDraft()
    if (draft && draft.server === server) return draft.directory
    const fromRoute = extractRouteDirectory(ctx.router.path())
    if (fromRoute) return fromRoute
    const mostRecent = projects().find((p) => p.server === server)?.directory
    if (mostRecent) return mostRecent
    return ctx.servers.get(server)?.data.location.default()?.directory ?? controller.defaultDirectory()
  })

  const isNewChatOrHomeRoute = createMemo(() => {
    if (ctx.sessions.current()) return false
    const route = ctx.router.path()
    if (route.startsWith("/settings")) return false
    const activeTab = ctx.tabs.list().find((t) => t.active)
    if (activeTab && !activeTab.session) return true
    return route === "/" || route.startsWith("/new-session")
  })

  const openQuickDialog = (dirOverride?: string) => {
    const targetDir = dirOverride ?? activeDirectory()
    if (!targetDir) {
      ctx.layout.settings(ctx.id)
      return
    }
    const targetServer = activeServer()
    void controller.refresh(targetDir, undefined, targetServer)
    ctx.dialogs.open((dialog) => (
      <ctx.ui.Dialog
        title={`MCP Control — ${formatProjectName(targetDir)} · ${controller.serverLabel(targetServer)}`}
        description="Toggle servers for this project before or during a chat, attach from catalog, or apply a preset."
        size="large"
        footer={
          <div class="mcpc-dialog-footer">
            <ctx.ui.Button
              variant="ghost"
              icon="settings-gear"
              onClick={() => {
                dialog.close()
                ctx.layout.settings(ctx.id)
              }}
            >
              Settings
            </ctx.ui.Button>
            <ctx.ui.Button
              variant="neutral"
              icon="plus"
              onClick={() =>
                openServerDialog({
                  ctx,
                  controller,
                  server: targetServer,
                  directory: targetDir,
                  defaultScope: "project",
                })
              }
            >
              Add Server
            </ctx.ui.Button>
            <ctx.ui.Button variant="contrast" onClick={dialog.close}>
              Done
            </ctx.ui.Button>
          </div>
        }
      >
        <div class="mcpc-dialog-panel">
          <McpControlPanel
            server={targetServer}
            directory={targetDir}
            controller={controller}
            hideHeader
          />
        </div>
      </ctx.ui.Dialog>
    ))
  }

  // Listen to native desktop menubar IPC commands
  const ipc = ctx.main(McpControlIpc)
  ipc.on("openPanel", () => {
    const session = ctx.sessions.current()
    if (session) ctx.layout.open(panelKey, session, { tab: "select" })
    else openQuickDialog()
  })
  ipc.on("openSettings", () => {
    ctx.layout.settings(ctx.id)
  })

  // Refresh snapshot whenever the active server, directory, or routed session changes
  createKeyed(
    () => {
      const dir = activeDirectory()
      if (!dir) return undefined
      const sessionID = ctx.sessions.current()?.id ?? ""
      return `${activeServer()}\n${dir}\n${sessionID}`
    },
    (key) => {
      const [server, directory, sessionID] = key.split("\n")
      void controller.refresh(directory, sessionID || undefined, server)
    },
  )

  // Subscribe to MCP status / config events and this plugin's RPC events on the ACTIVE server,
  // re-subscribing when the user moves between this Mac and a remote server (e.g. DOGEJO).
  createKeyed(
    () => {
      const ref = ctx.servers.get(activeServer())
      return ref?.data ? { server: activeServer(), data: ref.data, client: ref.client } : undefined
    },
    ({ server, data, client }) => {
      const refreshActive = () =>
        controller.refresh(activeDirectory(), ctx.sessions.current()?.id, server)

      const offStatus = data.on("mcp.status.changed", () => {
        const dir = activeDirectory()
        void refreshActive().then((snap) => {
          if (!snap || !ctx.stores.prefs.value.notifyOnFailure) return
          const failed = snap.servers.find((s) => s.status === "failed")
          if (failed) {
            ctx.toast.show({
              variant: "error",
              title: `MCP server failed: ${failed.name} · ${controller.serverLabel(server)}`,
              description: failed.error ?? "Open MCP Control for details",
              actions: [
                {
                  label: "Inspect",
                  run: () => {
                    const cur = ctx.sessions.current()
                    if (cur) ctx.layout.open(panelKey, cur, { tab: "select" })
                    else openQuickDialog(dir)
                  },
                },
              ],
            })
          }
        })
      })

      const offConfig = data.on("config.updated", () => {
        void refreshActive()
      })

      // Servers without this plugin have no RPC events; status/config events above still apply.
      let offRpc: (() => void) | undefined
      try {
        offRpc = client.rpc(McpControl).events.on("changed", () => {
          void refreshActive()
        })
      } catch {
        offRpc = undefined
      }

      onCleanup(() => {
        offStatus()
        offConfig()
        offRpc?.()
      })
    },
  )

  // Stable PanelTab descriptor (getters preserve locale reactivity without remounting)
  const mainTab: PanelTab = {
    id: "main",
    get title() {
      return ctx.t("panel.title")
    },
    closable: "compact",
    fallback: true,
  }

  // 1. Side Panel: Live Monitor + Project/Chat Toggle + Catalog + Presets
  ctx.add(Panel, {
    id: "main",
    region: "side",
    width: 380,
    mobile: {
      get title() {
        return ctx.t("panel.title")
      },
      order: 48,
      kind: "menu",
      icon: "mcp",
    },
    list: (input) => (input.open.includes("main") ? [mainTab] : []),
    render: (props) => (
      <McpControlPanel
        server={props.session.server.id}
        directory={props.session.directory}
        sessionID={props.session.id}
        controller={controller}
      />
    ),
  })

  // 2. Settings Page: Behavior, Global Config, Reusable Catalog CRUD
  ctx.add(SettingsPage, {
    id: ctx.id,
    icon: "mcp",
    get title() {
      return ctx.t("title")
    },
    get entries() {
      return [
        {
          id: "persist-default",
          title: ctx.t("settings.persist"),
          description: ctx.t("settings.persist.desc"),
          keywords: "mcp persist opencode jsonc project toggle",
        },
        {
          id: "composer-pill",
          title: ctx.t("settings.pill"),
          description: ctx.t("settings.pill.desc"),
          keywords: "mcp composer pill chat status",
        },
        {
          id: "draft-bar",
          title: ctx.t("settings.draftBar"),
          description: ctx.t("settings.draftBar.desc"),
          keywords: "mcp new chat draft bar project toggle",
        },
        {
          id: "titlebar-item",
          title: ctx.t("settings.titlebar"),
          description: ctx.t("settings.titlebar.desc"),
          keywords: "mcp titlebar monitor badge",
        },
        {
          id: "failure-notify",
          title: ctx.t("settings.notify"),
          description: ctx.t("settings.notify.desc"),
          keywords: "mcp failure alert error notification",
        },
      ]
    },
    render: (input) => (
      <McpControlSettings controller={controller} highlight={input.target} />
    ),
  })

  // 3. Composer Pill: Always-visible per-chat/project status & 1-click toggle menu
  ctx.add(ComposerPill, {
    id: "status",
    order: 20,
    show: (input) => {
      if (!ctx.stores.prefs.value.showComposerPill) return undefined
      const sessionServer = input.session.server.id
      const snap = controller.snapshot(input.session.directory, sessionServer)
      const servers = sortServersByPriority(snap?.servers ?? [])
      const stats = summarizeServers(servers)

      const tone =
        stats.failed > 0
          ? "danger"
          : stats.needsAuth > 0 || stats.pending > 0
            ? "warning"
            : stats.activeInChat > 0
              ? "success"
              : undefined

      const label =
        stats.failed > 0
          ? ctx.t("pill.failed", { count: stats.failed })
          : stats.activeInChat > 0
            ? ctx.t("pill.active", { count: stats.activeInChat })
            : ctx.t("pill.none")

      const serverRows: ComposerPillRow[] = servers.map((server) => {
        const isConnected = server.status === "connected"
        const icon =
          server.status === "failed"
            ? "circle-x"
            : server.status === "needs_auth"
              ? "warning"
              : isConnected
                ? server.chatMuted
                  ? "outline-eye-slash"
                  : "circle-check"
                : "minus"

        const rowTone =
          server.status === "failed"
            ? "danger"
            : server.status === "needs_auth" || server.chatMuted
              ? "warning"
              : isConnected
                ? "success"
                : undefined

        // Keep detail short so it never clips inside the popover menu
        const detail = server.chatMuted
          ? ctx.t("pill.mutedSuffix")
          : isConnected
            ? server.toolCount > 0
              ? `${server.toolCount} tools`
              : "on"
            : server.status === "disabled"
              ? "off"
              : server.status === "needs_auth"
                ? "auth"
                : server.status

        return {
          id: `server-${server.name}`,
          label: server.title || server.name,
          icon,
          tone: rowTone,
          detail,
          run: () => {
            if (server.source === "console") {
              ctx.layout.open(panelKey, input.session, { tab: "select" })
              return
            }
            void controller.toggleServer({
              server: sessionServer,
              directory: input.session.directory,
              name: server.name,
              enabled: !isConnected,
              persist: ctx.stores.prefs.value.persistByDefault && !snap?.readOnly,
              scope: "project",
              config: server.config,
            })
          },
        }
      })

      const rows: ComposerPillRow[] = [
        ...serverRows,
        {
          id: "__open_panel",
          label: ctx.t("pill.openPanel"),
          icon: "sliders",
          detail: "Panel",
          run: () => ctx.layout.open(panelKey, input.session, { tab: "select" }),
        },
        {
          id: "__open_settings",
          label: ctx.t("pill.openSettings"),
          icon: "settings-gear",
          run: () => ctx.layout.settings(ctx.id),
        },
      ]

      const remote = controller.isRemote(sessionServer)
      return {
        icon: "mcp",
        label: remote ? `${label} · ${controller.serverLabel(sessionServer)}` : label,
        tone,
        title: `${ctx.t("pill.title")} — ${controller.serverLabel(sessionServer)}`,
        rows,
      }
    },
  })

  // 4. New Chat / Draft Window Bottom Bar: Project-tied instant toggles & count before first prompt
  ctx.add(Slot, {
    at: "window.bottom",
    order: 15,
    render: () => (
      <Show when={ctx.stores.prefs.value.showDraftBar && isNewChatOrHomeRoute()}>
        <DraftMcpBar
          server={activeServer()}
          directory={activeDirectory()}
          projects={projects()}
          onSelectDirectory={(dir, server) => {
            setSelectedDraft({ server, directory: dir })
            void controller.refresh(dir, undefined, server)
          }}
          onOpenDialog={(dir) => openQuickDialog(dir)}
          controller={controller}
        />
      </Show>
    ),
  })

  // 5. Titlebar Monitor Pill (works on BOTH existing chats AND new chat / draft screens!)
  ctx.add(TitlebarItem, (): TitlebarItem | undefined => {
    if (!ctx.stores.prefs.value.showTitlebarItem) return undefined
    const session = ctx.sessions.current()
    const dir = activeDirectory()
    const server = activeServer()
    const snap = controller.snapshot(dir, server)
    const stats = summarizeServers(snap?.servers ?? [])
    const panelVisible = !!session && ctx.layout.state(panelKey, session) === "visible"

    const count = session ? stats.activeInChat : stats.connected
    const base =
      stats.failed > 0
        ? `MCP (${stats.failed} err)`
        : count > 0
          ? `MCP (${count})`
          : "MCP"
    const label = controller.isRemote(server) ? `${base} · ${controller.serverLabel(server)}` : base

    return {
      id: "monitor",
      label,
      title: `MCP Control on ${controller.serverLabel(server)} — ${count} active, ${stats.disabled} disabled`,
      icon: "mcp",
      busy: stats.pending > 0,
      pressed: panelVisible,
      run: () => {
        if (session) ctx.layout.toggle(panelKey, session)
        else openQuickDialog(dir)
      },
    }
  })

  // 6. Commands (Palette + Keybind + Slash command — works on both sessions and new chats!)
  ctx.add(
    Command,
    (): Command => ({
      id: "toggle",
      title: ctx.t("command.toggle"),
      description: "Open or close the live MCP server monitor and toggle panel",
      keywords: "mcp servers toggle monitor connect disconnect",
      group: "MCP",
      section: "general",
      bind: "mod+shift+m",
      slash: { name: "mcp-control" },
      featured: true,
      enabled: true,
      run: () => {
        const session = ctx.sessions.current()
        if (session) ctx.layout.toggle(panelKey, session)
        else openQuickDialog()
      },
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "settings",
      title: ctx.t("command.settings"),
      description: "Configure global MCP defaults and the reusable MCP server catalog",
      keywords: "mcp settings catalog config",
      group: "MCP",
      section: "general",
      run: () => ctx.layout.settings(ctx.id),
    }),
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "add",
      title: ctx.t("command.add"),
      description: "Add a local or remote MCP server to this project, global config, or catalog",
      keywords: "mcp add server remote local",
      group: "MCP",
      section: "general",
      run: () =>
        openServerDialog({
          ctx,
          controller,
          server: activeServer(),
          directory: activeDirectory(),
          defaultScope: activeDirectory() ? "project" : "catalog",
        }),
    }),
  )

  // 7. Side panel "+" Launcher MenuItem
  ctx.add(MenuItem, (): MenuItem => {
    const session = ctx.sessions.current()
    const stats = summarizeServers(
      controller.snapshot(session?.directory, session?.server.id)?.servers ?? [],
    )
    return {
      menu: "session.panel",
      id: "open",
      title: ctx.t("menu.open"),
      icon: "mcp",
      keybind: `${ctx.id}.toggle`,
      description: `${stats.activeInChat} active`,
      opened: !!session && ctx.layout.state(panelKey, session) !== "closed",
      run: () => {
        if (session) ctx.layout.open(panelKey, session, { tab: "select" })
      },
    }
  })

  // 8. Project Location Menu Slot
  ctx.add(Slot, {
    at: "session.location.menu",
    order: 25,
    render: (input) => (
      <ctx.ui.MenuItem
        label={ctx.t("menu.open")}
        icon="mcp"
        keys={ctx.keybinds.keybind(`${ctx.id}.toggle`)}
        onSelect={() => ctx.layout.open(panelKey, input.session, { tab: "select" })}
      />
    ),
  })
}
