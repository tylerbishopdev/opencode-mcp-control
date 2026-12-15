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
import { createMcpController, sortServersByPriority, summarizeServers } from "./state"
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
  const controller = createMcpController(ctx)
  const panelKey = `${ctx.id}:main`

  // Tracks the project selected for new-chat / draft screens
  const [selectedDraftDir, setSelectedDraftDir] = createSignal<string | undefined>(undefined)

  // Inject styles while plugin is active
  ctx.add(Style, css)

  // Reactive list of known OpenCode projects sorted by most recently active
  const projects = createMemo<ProjectChoice[]>(() => {
    const data = ctx.servers.get("sidecar")?.data
    const list = data?.project.list() ?? []
    const sorted = [...list].sort(
      (a, b) => (b.time?.active ?? b.time?.updated ?? 0) - (a.time?.active ?? a.time?.updated ?? 0),
    )
    const uniqueProjects: Array<{ directory: string; name?: string }> = []
    const seen = new Set<string>()
    const baseNameCounts = new Map<string, number>()
    for (const proj of sorted) {
      const dir = proj.canonical
      if (!dir || seen.has(dir)) continue
      seen.add(dir)
      const short = formatProjectName(dir, proj.name, false)
      baseNameCounts.set(short, (baseNameCounts.get(short) ?? 0) + 1)
      uniqueProjects.push({ directory: dir, name: proj.name })
    }
    return uniqueProjects.map(({ directory, name }) => {
      const short = formatProjectName(directory, name, false)
      const needsDisambiguation = (baseNameCounts.get(short) ?? 0) > 1
      return {
        directory,
        label: formatProjectName(directory, name, needsDisambiguation),
      }
    })
  })

  // Remember the last active session directory so opening a New Chat from it inherits its project immediately
  createKeyed(
    () => ctx.sessions.current()?.directory,
    (dir) => {
      setSelectedDraftDir(dir)
    },
  )

  // Effective project directory across BOTH existing chats and new-chat / draft screens
  const activeDirectory = createMemo<string | undefined>(() => {
    const session = ctx.sessions.current()
    if (session) return session.directory
    const explicit = selectedDraftDir()
    if (explicit) return explicit
    const fromRoute = extractRouteDirectory(ctx.router.path())
    if (fromRoute) return fromRoute
    const mostRecent = projects()[0]?.directory
    if (mostRecent) return mostRecent
    return ctx.servers.get("sidecar")?.data.location.default()?.directory ?? controller.defaultDirectory()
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
    void controller.refresh(targetDir)
    ctx.dialogs.open((dialog) => (
      <ctx.ui.Dialog
        title={`MCP Control — ${formatProjectName(targetDir)}`}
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

  // Refresh snapshot whenever active directory or routed session changes
  createKeyed(
    () => {
      const dir = activeDirectory()
      if (!dir) return undefined
      const sessionID = ctx.sessions.current()?.id ?? ""
      return `${dir}\n${sessionID}`
    },
    (key) => {
      const [directory, sessionID] = key.split("\n")
      void controller.refresh(directory, sessionID || undefined)
    },
  )

  // Subscribe to live server-side RPC change events + sidecar MCP status events
  createKeyed(
    () => ctx.servers.get("sidecar")?.data,
    (data) => {
      const offStatus = data.on("mcp.status.changed", () => {
        const dir = activeDirectory()
        const session = ctx.sessions.current()
        void controller.refresh(dir, session?.id).then((snap) => {
          if (!snap || !ctx.stores.prefs.value.notifyOnFailure) return
          const failed = snap.servers.find((s) => s.status === "failed")
          if (failed) {
            ctx.toast.show({
              variant: "error",
              title: `MCP server failed: ${failed.name}`,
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
        const dir = activeDirectory()
        const session = ctx.sessions.current()
        void controller.refresh(dir, session?.id)
      })

      const offRpc = ctx.client.rpc(McpControl).events.on("changed", () => {
        const dir = activeDirectory()
        const session = ctx.sessions.current()
        void controller.refresh(dir, session?.id)
      })

      onCleanup(() => {
        offStatus()
        offConfig()
        offRpc()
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
      const snap = controller.snapshot(input.session.directory)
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
              directory: input.session.directory,
              name: server.name,
              enabled: !isConnected,
              persist: ctx.stores.prefs.value.persistByDefault,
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

      return {
        icon: "mcp",
        label,
        tone,
        title: ctx.t("pill.title"),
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
          directory={activeDirectory()}
          projects={projects()}
          onSelectDirectory={(dir) => {
            setSelectedDraftDir(dir)
            void controller.refresh(dir)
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
    const snap = controller.snapshot(dir)
    const stats = summarizeServers(snap?.servers ?? [])
    const panelVisible = !!session && ctx.layout.state(panelKey, session) === "visible"

    const count = session ? stats.activeInChat : stats.connected
    const label =
      stats.failed > 0
        ? `MCP (${stats.failed} err)`
        : count > 0
          ? `MCP (${count})`
          : "MCP"

    return {
      id: "monitor",
      label,
      title: `MCP Control — ${count} active, ${stats.disabled} disabled`,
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
          directory: activeDirectory(),
          defaultScope: activeDirectory() ? "project" : "catalog",
        }),
    }),
  )

  // 7. Side panel "+" Launcher MenuItem
  ctx.add(MenuItem, (): MenuItem => {
    const session = ctx.sessions.current()
    const stats = summarizeServers(controller.snapshot(session?.directory)?.servers ?? [])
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
