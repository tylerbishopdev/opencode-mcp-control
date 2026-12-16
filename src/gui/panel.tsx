import { createMemo, createSignal, For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { CatalogServerDto, ServerItemDto } from "../rpc"
import type { definition } from "./definition"
import { openServerDialog } from "./server-dialog"
import { sortServersByPriority, summarizeServers, type McpController } from "./state"

type PanelTabKey = "project" | "active" | "catalog" | "presets"

function shortenPath(fullPath: string): string {
  const homeMatch = fullPath.match(/^\/(?:Users|home)\/[^/]+/)
  if (homeMatch) return fullPath.replace(homeMatch[0], "~")
  return fullPath
}

function statusLabel(status: ServerItemDto["status"]): string {
  switch (status) {
    case "connected":
      return "Connected"
    case "pending":
      return "Connecting…"
    case "needs_auth":
      return "Needs Auth"
    case "failed":
      return "Failed"
    default:
      return "Disabled"
  }
}

export function McpControlPanel(props: {
  readonly server: string
  readonly directory: string
  readonly sessionID?: string
  readonly controller: McpController
  readonly hideHeader?: boolean
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const [activeTab, setActiveTab] = createSignal<PanelTabKey>("project")
  const [query, setQuery] = createSignal("")
  const [showHierarchy, setShowHierarchy] = createSignal(false)

  const server = () => props.server
  const directory = () => props.directory
  const sessionID = () => props.sessionID
  const snap = () => props.controller.snapshot(directory(), server())
  const readOnly = () => snap()?.readOnly === true
  const persistMode = () => ctx.stores.prefs.value.persistByDefault && !readOnly()
  const machineLabel = () => {
    const label = props.controller.serverLabel(server())
    const host = snap()?.host?.hostname
    return host && !label.toLowerCase().includes(host.toLowerCase().split(".")[0]) ? `${label} (${host})` : label
  }

  const setPersistMode = (persist: boolean) => {
    ctx.stores.prefs.update((draft) => {
      draft.persistByDefault = persist
      return undefined
    })
  }

  const summary = createMemo(() => summarizeServers(snap()?.servers ?? []))

  const filteredServers = createMemo(() => {
    const q = query().trim().toLowerCase()
    const list = sortServersByPriority(snap()?.servers ?? [])
    return list.filter((item) => {
      if (activeTab() === "active" && item.status !== "connected") return false
      if (!q) return true
      return (
        item.name.toLowerCase().includes(q) ||
        item.target.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q)
      )
    })
  })

  const filteredCatalog = createMemo(() => {
    const q = query().trim().toLowerCase()
    const list = snap()?.catalog ?? []
    if (!q) return list
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q)),
    )
  })

  const revealPath = async (filePath: string) => {
    // Paths on a remote server don't exist on this Mac: copy instead of revealing.
    if (!props.controller.isRemote(server()) && ctx.desktop && (await ctx.desktop.reveal(filePath))) return
    await ctx.system.copy(filePath)
    ctx.toast.show({ variant: "default", title: "Copied path", description: filePath })
  }

  const renderServerCard = (item: ServerItemDto) => {
    const isConnected = () => item.status === "connected"
    const isBusy = () => props.controller.busyServer(item.name, server())
    const currentSessionId = () => (readOnly() ? undefined : sessionID())

    const menuItems = () => readOnly() ? [
      {
        label: "Copy Server Name",
        icon: "copy" as const,
        onSelect: () => void ctx.system.copy(item.name),
      },
    ] : [
      {
        label: "Persist Enabled in Project opencode.jsonc",
        icon: "check" as const,
        onSelect: () =>
          void props.controller.toggleServer({
            server: server(),
            directory: directory(),
            name: item.name,
            enabled: true,
            persist: true,
            scope: "project",
            config: item.config,
          }),
      },
      {
        label: "Persist Disabled in Project opencode.jsonc",
        icon: "minus" as const,
        onSelect: () =>
          void props.controller.toggleServer({
            server: server(),
            directory: directory(),
            name: item.name,
            enabled: false,
            persist: true,
            scope: "project",
            config: item.config,
          }),
      },
      ...(item.status === "connected" && currentSessionId()
        ? [
            {
              label: item.chatMuted
                ? "Unmute in This Chat"
                : "Mute in This Chat Only",
              icon: (item.chatMuted ? "eye" : "outline-eye-slash") as "eye" | "outline-eye-slash",
              onSelect: () =>
                void props.controller.toggleChatMute({
                  server: server(),
                  directory: directory(),
                  sessionID: currentSessionId()!,
                  name: item.name,
                  muted: !item.chatMuted,
                }),
            },
          ]
        : []),
      { type: "separator" as const },
      ...(item.sourcePath
        ? [
            {
              label: `Reveal ${shortenPath(item.sourcePath)}`,
              icon: "folder" as const,
              onSelect: () => void revealPath(item.sourcePath!),
            },
          ]
        : []),
      ...(item.source === "project"
        ? [
            {
              label: "Remove from Project opencode.jsonc",
              icon: "trash" as const,
              onSelect: () =>
                void props.controller.removeConfigServer({
                  server: server(),
                  directory: directory(),
                  scope: "project",
                  name: item.name,
                }),
            },
          ]
        : []),
      {
        label: "Copy Server Name",
        icon: "copy" as const,
        onSelect: () => void ctx.system.copy(item.name),
      },
    ]

    return (
      <div
        class={`mcpc-card ${
          item.status === "connected"
            ? "mcpc-card--connected"
            : item.status === "failed"
              ? "mcpc-card--failed"
              : ""
        }`}
      >
        <div class="mcpc-card-top">
          <div class="mcpc-card-info">
            <div class="mcpc-card-title-row">
              <span class="mcpc-card-name">{item.title || item.name}</span>
              <span class={`mcpc-badge mcpc-badge--${item.status}`}>
                <span class="mcpc-dot" />
                {statusLabel(item.status)}
              </span>
              <span class="mcpc-scope-tag">{item.source}</span>
              <Show when={item.chatMuted}>
                <span class="mcpc-badge mcpc-badge--muted">Muted in chat</span>
              </Show>
            </div>
            <Show when={item.target}>
              <div class="mcpc-card-target" title={item.target}>
                {item.target}
              </div>
            </Show>
          </div>

          <div class="mcpc-card-actions">
            <Show when={isConnected() && currentSessionId()}>
              <ui.Tooltip
                value={
                  item.chatMuted
                    ? "Unmute for this chat"
                    : "Mute for this chat only (keeps project connection active)"
                }
              >
                <ui.IconButton
                  icon={item.chatMuted ? "outline-eye-slash" : "eye"}
                  label={item.chatMuted ? "Unmute in chat" : "Mute in chat"}
                  variant="ghost"
                  size="small"
                  pressed={item.chatMuted}
                  disabled={isBusy()}
                  onClick={() =>
                    void props.controller.toggleChatMute({
                      server: server(),
                      directory: directory(),
                      sessionID: currentSessionId()!,
                      name: item.name,
                      muted: !item.chatMuted,
                    })
                  }
                />
              </ui.Tooltip>
            </Show>

            <Show when={!isBusy()} fallback={<ui.Loader size="small" />}>
              <ui.Switch
                label={`Toggle ${item.name}`}
                hideLabel
                checked={isConnected() || item.status === "pending"}
                disabled={item.source === "console"}
                onChange={(checked) =>
                  void props.controller.toggleServer({
                    server: server(),
                    directory: directory(),
                    name: item.name,
                    enabled: checked,
                    persist: persistMode(),
                    scope: "project",
                    config: item.config,
                  })
                }
              />
            </Show>

            <ui.Menu
              label={`Actions for ${item.name}`}
              trigger="icon"
              icon="outline-dots"
              placement="bottom-end"
              items={menuItems()}
            />
          </div>
        </div>

        <div class="mcpc-card-meta">
          <span>{item.type}</span>
          <Show when={item.toolCount > 0}>
            <span>· {item.toolCount} tools</span>
          </Show>
          <Show when={item.configDisabled && isConnected()}>
            <span>· runtime override (disabled in config)</span>
          </Show>
          <Show when={!item.configDisabled && item.status === "disabled" && item.source !== "runtime"}>
            <span>· disconnected at runtime</span>
          </Show>
        </div>

        <Show when={item.error}>
          {(errText) => <div class="mcpc-card-error">{errText()}</div>}
        </Show>

        <Show when={item.status === "needs_auth"}>
          <div class="mcpc-card-desc">
            Run <code>/mcps</code> in chat and select <strong>{item.name}</strong> to finish OAuth sign-in.
          </div>
        </Show>
      </div>
    )
  }

  const renderCatalogCard = (entry: CatalogServerDto) => {
    const isBusy = () => props.controller.busyServer(entry.name, server())
    return (
      <div class="mcpc-card">
        <div class="mcpc-card-top">
          <div class="mcpc-card-info">
            <div class="mcpc-card-title-row">
              <span class="mcpc-card-name">{entry.name}</span>
              <span class="mcpc-scope-tag">{entry.type}</span>
              <Show when={entry.attached}>
                <span class="mcpc-badge mcpc-badge--connected">In project</span>
              </Show>
            </div>
            <Show when={entry.description}>
              <div class="mcpc-card-desc">{entry.description}</div>
            </Show>
            <div class="mcpc-card-target" title={entry.target}>
              {entry.target}
            </div>
          </div>
        </div>

        <div class="mcpc-inline-actions">
          <ui.Button
            size="small"
            variant="contrast"
            icon="bolt"
            busy={isBusy()}
            onClick={() =>
              void props.controller.attachCatalogServer({
                server: server(),
                directory: directory(),
                entry,
                persist: persistMode(),
                enable: true,
                scope: "project",
              })
            }
          >
            {persistMode() ? "Add & Connect (Project)" : "Connect Now"}
          </ui.Button>
          <Show when={!persistMode()}>
            <ui.Button
              size="small"
              variant="ghost"
              icon="folder"
              disabled={isBusy()}
              onClick={() =>
                void props.controller.attachCatalogServer({
                  server: server(),
                  directory: directory(),
                  entry,
                  persist: true,
                  enable: false,
                  scope: "project",
                })
              }
            >
              Save to Project (Disabled)
            </ui.Button>
          </Show>
        </div>
      </div>
    )
  }

  return (
    <div class="mcpc-panel">
      <Show when={!props.hideHeader}>
        <div class="mcpc-header">
          <div class="mcpc-header-title">
            <div class="mcpc-header-name">
              <ui.Icon name="mcp" size="small" />
              <span>{ctx.t("panel.title")}</span>
            </div>
            <div class="mcpc-header-path" title={`${machineLabel()} · ${directory()}`}>
              <span class="mcpc-scope-tag">{machineLabel()}</span> {shortenPath(directory())}
            </div>
          </div>

          <div class="mcpc-header-actions">
            <ui.Tooltip value={ctx.t("panel.add")}>
              <ui.IconButton
                icon="plus"
                label={ctx.t("panel.add")}
                variant="ghost"
                size="small"
                onClick={() =>
                  openServerDialog({
                    ctx,
                    controller: props.controller,
                    server: server(),
                    directory: directory(),
                    defaultScope: "project",
                  })
                }
              />
            </ui.Tooltip>
            <ui.Tooltip value="Toggle config hierarchy view">
              <ui.IconButton
                icon="file-tree"
                label="Config hierarchy"
                variant="ghost"
                size="small"
                pressed={showHierarchy()}
                onClick={() => setShowHierarchy((prev) => !prev)}
              />
            </ui.Tooltip>
            <ui.Tooltip value={ctx.t("panel.refresh")}>
              <ui.IconButton
                icon="refresh"
                label={ctx.t("panel.refresh")}
                variant="ghost"
                size="small"
                busy={props.controller.loading()}
                onClick={() => void props.controller.refresh(directory(), sessionID(), server())}
              />
            </ui.Tooltip>
            <ui.Tooltip value={ctx.t("panel.settings")}>
              <ui.IconButton
                icon="settings-gear"
                label={ctx.t("panel.settings")}
                variant="ghost"
                size="small"
                onClick={() => ctx.layout.settings(ctx.id)}
              />
            </ui.Tooltip>
          </div>
        </div>
      </Show>

      <div class="mcpc-summary-bar">
        <div class="mcpc-stats">
          <span class="mcpc-badge mcpc-badge--connected">
            <span class="mcpc-dot" />
            {summary().activeInChat} active
          </span>
          <span class="mcpc-badge mcpc-badge--disabled">
            {summary().disabled} off
          </span>
          <Show when={summary().mutedInChat > 0}>
            <span class="mcpc-badge mcpc-badge--muted">
              {summary().mutedInChat} muted
            </span>
          </Show>
          <Show when={summary().needsAuth > 0}>
            <span class="mcpc-badge mcpc-badge--needs_auth">
              {summary().needsAuth} auth
            </span>
          </Show>
          <Show when={summary().failed > 0}>
            <span class="mcpc-badge mcpc-badge--failed">
              {summary().failed} failed
            </span>
          </Show>
        </div>

        <ui.Tooltip
          value={
            persistMode()
              ? ctx.t("panel.mode.tooltip.persist")
              : ctx.t("panel.mode.tooltip.runtime")
          }
        >
          <div class="mcpc-mode-toggle">
            <button
              type="button"
              class={`mcpc-mode-btn ${!persistMode() ? "mcpc-mode-btn--active" : ""}`}
              onClick={() => setPersistMode(false)}
            >
              {ctx.t("panel.mode.runtime")}
            </button>
            <button
              type="button"
              class={`mcpc-mode-btn ${persistMode() ? "mcpc-mode-btn--active" : ""}`}
              onClick={() => setPersistMode(true)}
            >
              {ctx.t("panel.mode.persist")}
            </button>
          </div>
        </ui.Tooltip>
      </div>

      <div class="mcpc-controls">
        <div class="mcpc-tabs">
          <button
            type="button"
            class={`mcpc-tab ${activeTab() === "project" ? "mcpc-tab--active" : ""}`}
            onClick={() => setActiveTab("project")}
          >
            <span>{ctx.t("panel.tab.project")}</span>
            <span class="mcpc-tab-count">{summary().total}</span>
          </button>
          <button
            type="button"
            class={`mcpc-tab ${activeTab() === "active" ? "mcpc-tab--active" : ""}`}
            onClick={() => setActiveTab("active")}
          >
            <span>{ctx.t("panel.tab.active")}</span>
            <span class="mcpc-tab-count">{summary().connected}</span>
          </button>
          <button
            type="button"
            class={`mcpc-tab ${activeTab() === "catalog" ? "mcpc-tab--active" : ""}`}
            onClick={() => setActiveTab("catalog")}
          >
            <span>{ctx.t("panel.tab.catalog")}</span>
            <span class="mcpc-tab-count">{snap()?.catalog.length ?? 0}</span>
          </button>
          <button
            type="button"
            class={`mcpc-tab ${activeTab() === "presets" ? "mcpc-tab--active" : ""}`}
            onClick={() => setActiveTab("presets")}
          >
            {ctx.t("panel.tab.presets")}
          </button>
        </div>

        <Show when={activeTab() !== "presets"}>
          <ui.TextInput
            label="Filter servers"
            type="search"
            placeholder="Filter by server name, URL, or scope…"
            value={query()}
            onInput={setQuery}
          />
        </Show>

        <Show when={showHierarchy() && snap()}>
          {(current) => (
            <div class="mcpc-hierarchy">
              <strong>Active Config Hierarchy (lowest → highest):</strong>
              <For each={current().configSources}>
                {(src) => (
                  <div class="mcpc-hierarchy-row">
                    <span class="mcpc-hierarchy-path" title={src.path}>
                      [{src.scope}] {shortenPath(src.path)}
                    </span>
                    <ui.IconButton
                      icon="folder"
                      label="Reveal config"
                      variant="ghost"
                      size="small"
                      onClick={() => void revealPath(src.path)}
                    />
                  </div>
                )}
              </For>
              <Show when={current().configSources.length === 0}>
                <span>No opencode.jsonc files found in this path yet.</span>
              </Show>
            </div>
          )}
        </Show>
      </div>

      <div class="mcpc-body">
        <Show when={props.controller.error()}>
          {(errMsg) => <div class="mcpc-card-error">{errMsg()}</div>}
        </Show>

        <Show when={readOnly()}>
          <div class="mcpc-card-desc">
            Live status only on <strong>{machineLabel()}</strong>. {snap()?.readOnlyReason}
          </div>
        </Show>

        <Show
          when={snap()}
          fallback={
            <div class="mcpc-empty">
              <ui.Loader size="normal" />
              <span>Loading MCP servers for this workspace…</span>
            </div>
          }
        >
          <Show when={activeTab() === "project" || activeTab() === "active"}>
            <For
              each={filteredServers()}
              fallback={
                <div class="mcpc-empty">
                  <span>{ctx.t("panel.empty")}</span>
                  <ui.Button
                    size="small"
                    variant="neutral"
                    icon="plus"
                    onClick={() => setActiveTab("catalog")}
                  >
                    Browse Reusable Catalog
                  </ui.Button>
                </div>
              }
            >
              {(item) => renderServerCard(item)}
            </For>
          </Show>

          <Show when={activeTab() === "catalog"}>
            <For
              each={filteredCatalog()}
              fallback={
                <div class="mcpc-empty">
                  <span>No catalog servers match your search.</span>
                </div>
              }
            >
              {(entry) => renderCatalogCard(entry)}
            </For>
          </Show>

          <Show when={activeTab() === "presets"}>
            <For
              each={snap()?.presets ?? []}
              fallback={
                <div class="mcpc-empty">
                  <span>No starter presets configured in mcp-catalog.json.</span>
                </div>
              }
            >
              {(preset) => (
                <div class="mcpc-card">
                  <div class="mcpc-card-title-row">
                    <span class="mcpc-card-name">{preset.name}</span>
                  </div>
                  <div class="mcpc-card-desc">{preset.description}</div>
                  <div class="mcpc-card-meta">
                    Servers: {preset.servers.join(", ")}
                  </div>
                  <div class="mcpc-inline-actions">
                    <ui.Button
                      size="small"
                      variant="contrast"
                      icon="bolt"
                      onClick={() =>
                        void props.controller.applyPreset({
                          server: server(),
                          directory: directory(),
                          servers: preset.servers,
                          persist: true,
                          enable: true,
                        })
                      }
                    >
                      Save & Connect
                    </ui.Button>
                    <ui.Button
                      size="small"
                      variant="ghost"
                      icon="folder"
                      onClick={() =>
                        void props.controller.applyPreset({
                          server: server(),
                          directory: directory(),
                          servers: preset.servers,
                          persist: true,
                          enable: false,
                        })
                      }
                    >
                      Add Disabled to Project
                    </ui.Button>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  )
}
