import { createMemo, For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { summarizeServers, type McpController } from "./state"

export interface ProjectChoice {
  readonly directory: string
  readonly label: string
}

function formatDirLabel(dir: string, explicitName?: string): string {
  if (explicitName && explicitName.trim()) return explicitName.trim()
  const parts = dir.split("/").filter(Boolean)
  if (parts.length >= 2) return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`
  return parts[0] || dir
}

export function DraftMcpBar(props: {
  readonly directory: string | undefined
  readonly projects: readonly ProjectChoice[]
  readonly onSelectDirectory: (directory: string) => void
  readonly onOpenDialog: (directory: string) => void
  readonly controller: McpController
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  const snap = () => (props.directory ? props.controller.snapshot(props.directory) : undefined)
  const servers = () => snap()?.servers ?? []
  const stats = createMemo(() => summarizeServers(servers()))
  const persistMode = () => ctx.stores.prefs.value.persistByDefault

  const setPersistMode = (persist: boolean) => {
    ctx.stores.prefs.update((draft) => {
      draft.persistByDefault = persist
      return undefined
    })
  }

  const selectOptions = createMemo(() => {
    const map = new Map<string, string>()
    for (const p of props.projects) {
      map.set(p.directory, p.label)
    }
    if (props.directory && !map.has(props.directory)) {
      map.set(props.directory, formatDirLabel(props.directory))
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }))
  })

  const badgeToneClass = () => {
    if (stats().failed > 0) return "mcpc-badge--failed"
    if (stats().needsAuth > 0 || stats().pending > 0) return "mcpc-badge--needs_auth"
    if (stats().connected > 0) return "mcpc-badge--connected"
    return "mcpc-badge--disabled"
  }

  const badgeText = () => {
    if (stats().failed > 0) return ctx.t("pill.failed", { count: stats().failed })
    if (stats().connected > 0) return ctx.t("pill.active", { count: stats().connected })
    return ctx.t("pill.none")
  }

  return (
    <Show when={props.directory}>
      {(dir) => (
        <div class="mcpc-draft-bar">
          <div class="mcpc-draft-left">
            <span class={`mcpc-badge ${badgeToneClass()}`}>
              <ui.Icon name="mcp" size="small" />
              <span>{badgeText()}</span>
            </span>

            <Show when={selectOptions().length > 0}>
              <div class="mcpc-draft-project">
                <ui.Select
                  label="Project for MCP controls"
                  options={selectOptions()}
                  value={dir()}
                  onChange={props.onSelectDirectory}
                />
              </div>
            </Show>
          </div>

          <div class="mcpc-draft-chips">
            <For
              each={servers()}
              fallback={
                <span style={{ opacity: 0.65 }}>
                  {props.controller.loading()
                    ? "Loading project MCP servers…"
                    : "No MCP servers configured for this project"}
                </span>
              }
            >
              {(server) => {
                const isConnected = () => server.status === "connected"
                const isBusy = () => props.controller.busyServer(server.name)
                return (
                  <button
                    type="button"
                    class={`mcpc-chip mcpc-chip--${server.status}`}
                    disabled={isBusy() || server.source === "console"}
                    title={
                      server.source === "console"
                        ? `${server.title || server.name} (managed by OpenCode Console)`
                        : `Click to ${isConnected() ? "disconnect" : "connect"} ${server.name} (${server.source})`
                    }
                    onClick={() =>
                      void props.controller.toggleServer({
                        directory: dir(),
                        name: server.name,
                        enabled: !isConnected(),
                        persist: persistMode(),
                        scope: "project",
                        config: server.config,
                      })
                    }
                  >
                    <ui.Icon
                      name={
                        server.status === "failed"
                          ? "circle-x"
                          : server.status === "needs_auth"
                            ? "warning"
                            : isConnected()
                              ? "circle-check"
                              : "minus"
                      }
                      size="small"
                    />
                    <span>{server.title || server.name}</span>
                    <Show when={isConnected() && server.toolCount > 0}>
                      <span class="mcpc-chip-tools">{server.toolCount}</span>
                    </Show>
                  </button>
                )
              }}
            </For>
          </div>

          <div class="mcpc-draft-right">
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

            <ui.Button
              size="small"
              variant="ghost"
              icon="sliders"
              onClick={() => props.onOpenDialog(dir())}
            >
              Manage
            </ui.Button>
          </div>
        </div>
      )}
    </Show>
  )
}
