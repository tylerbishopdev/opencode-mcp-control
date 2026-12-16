import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { usePlugin } from "@opencode/plugin/gui"
import type { ServerItemDto } from "../rpc"
import type { definition } from "./definition"
import { sortServersByPriority, summarizeServers, type McpController } from "./state"

export interface ProjectChoice {
  readonly server: string
  /** Set only when projects from more than one OpenCode server are listed. */
  readonly serverLabel?: string
  readonly directory: string
  readonly label: string
}

type OpenMenu = "none" | "project" | "servers"

interface AnchorPos {
  left: number
  bottom: number
}

function formatDirBasename(dir: string): string {
  const parts = dir.split("/").filter(Boolean)
  return parts[parts.length - 1] || dir
}

function shortenPath(fullPath: string): string {
  const homeMatch = fullPath.match(/^\/(?:Users|home)\/[^/]+/)
  if (homeMatch) return fullPath.replace(homeMatch[0], "~")
  return fullPath
}

function estimateChipWidth(server: ServerItemDto): number {
  const label = server.title || server.name
  const textPx = Math.min(label.length, 24) * 6.8
  const toolsPx = server.status === "connected" && server.toolCount > 0 ? 22 : 0
  const lockPx = server.source === "console" ? 16 : 0
  // Horizontal padding (16) + dot (6) + gaps (10) + border (2) + flex gap (6)
  return Math.ceil(40 + textPx + toolsPx + lockPx)
}

function clampPopoverPosition(rect: DOMRect, width: number): AnchorPos {
  const margin = 12
  const maxLeft = Math.max(margin, window.innerWidth - width - margin)
  const left = Math.max(margin, Math.min(rect.left, maxLeft))
  const bottom = Math.max(46, window.innerHeight - rect.top + 8)
  return { left, bottom }
}

/* Crisp 12x12 stroke icons — deterministic sizing & exact vertical centering */

function FolderIcon() {
  return (
    <svg class="mcpc-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 4.5C2 3.67 2.67 3 3.5 3H6.4L7.7 4.5H12.5C13.33 4.5 14 5.17 14 6V11.5C14 12.33 13.33 13 12.5 13H3.5C2.67 13 2 12.33 2 11.5V4.5Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
    </svg>
  )
}

function ChevronUpDownIcon() {
  return (
    <svg class="mcpc-ico mcpc-ico--muted" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M5 6.25L8 3.5L11 6.25M5 9.75L8 12.5L11 9.75"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

function ChevronUpIcon(props: { open?: boolean }) {
  return (
    <svg
      class={`mcpc-ico mcpc-ico--muted${props.open ? " mcpc-ico--rotated" : ""}`}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M4.5 10L8 6.5L11.5 10"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg class="mcpc-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 3.25V12.75M3.25 8H12.75"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </svg>
  )
}

function SlidersIcon() {
  return (
    <svg class="mcpc-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
      />
      <circle cx="5.5" cy="4.5" r="1.5" fill="currentColor" />
      <circle cx="10.5" cy="8" r="1.5" fill="currentColor" />
      <circle cx="6.5" cy="11.5" r="1.5" fill="currentColor" />
    </svg>
  )
}

function LockIcon() {
  return (
    <svg class="mcpc-ico mcpc-ico--xs" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="3.5"
        y="7.25"
        width="9"
        height="6.25"
        rx="1.5"
        stroke="currentColor"
        stroke-width="1.35"
      />
      <path
        d="M5.5 7.25V5.25C5.5 3.87 6.62 2.75 8 2.75C9.38 2.75 10.5 3.87 10.5 5.25V7.25"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg class="mcpc-ico mcpc-ico--muted" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.25" cy="7.25" r="4.25" stroke="currentColor" stroke-width="1.4" />
      <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg class="mcpc-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8.25L6.5 11.25L12.5 4.75"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  )
}

export function DraftMcpBar(props: {
  readonly server: string
  readonly directory: string | undefined
  readonly projects: readonly ProjectChoice[]
  readonly onSelectDirectory: (directory: string, server: string) => void
  readonly onOpenDialog: (directory: string) => void
  readonly controller: McpController
}) {
  const ctx = usePlugin<typeof definition>()

  let centerRef: HTMLDivElement | undefined
  let statusBtnRef: HTMLButtonElement | undefined
  let projectBtnRef: HTMLButtonElement | undefined
  let serversBtnRef: HTMLButtonElement | undefined
  let popoverRef: HTMLDivElement | undefined
  let searchInputRef: HTMLInputElement | undefined

  const [centerWidth, setCenterWidth] = createSignal(640)
  const [openMenu, setOpenMenu] = createSignal<OpenMenu>("none")
  const [anchorPos, setAnchorPos] = createSignal<AnchorPos>({ left: 12, bottom: 48 })
  const [activeAnchorEl, setActiveAnchorEl] = createSignal<HTMLElement | undefined>(undefined)
  const [searchQuery, setSearchQuery] = createSignal("")

  const snap = () =>
    props.directory ? props.controller.snapshot(props.directory, props.server) : undefined
  const sortedServers = createMemo(() => sortServersByPriority(snap()?.servers ?? []))
  const activeServers = createMemo(() =>
    sortedServers().filter((s) => s.status !== "disabled"),
  )
  const inactiveServers = createMemo(() =>
    sortedServers().filter((s) => s.status === "disabled"),
  )
  const stats = createMemo(() => summarizeServers(sortedServers()))
  const persistMode = () => ctx.stores.prefs.value.persistByDefault && !snap()?.readOnly

  const setPersistMode = (persist: boolean) => {
    ctx.stores.prefs.update((draft) => {
      draft.persistByDefault = persist
      return undefined
    })
  }

  const projectOptions = createMemo<ProjectChoice[]>(() => {
    const list = [...props.projects]
    const dir = props.directory
    if (dir && !list.some((p) => p.server === props.server && p.directory === dir)) {
      list.unshift({ server: props.server, directory: dir, label: formatDirBasename(dir) })
    }
    return list
  })

  const isCurrent = (opt: ProjectChoice) =>
    opt.server === props.server && opt.directory === props.directory

  const currentProject = createMemo(() => projectOptions().find(isCurrent))

  const currentProjectLabel = createMemo(() => {
    const dir = props.directory
    if (!dir) return ""
    const cur = currentProject()
    const label = cur?.label ?? formatDirBasename(dir)
    return cur?.serverLabel ? `${label} · ${cur.serverLabel}` : label
  })

  // Priority+ dynamic calculation: show only active/alert chips that cleanly fit
  // beside the "+ Servers" popover trigger — zero overflow, zero horizontal scrolling.
  const chipLayout = createMemo(() => {
    const active = activeServers()
    const triggerReserve = 148
    const available = Math.max(0, centerWidth() - triggerReserve)
    const visible: ServerItemDto[] = []
    let used = 0

    for (const server of active) {
      const w = estimateChipWidth(server)
      if (used + w <= available) {
        visible.push(server)
        used += w
      } else {
        break
      }
    }

    const hiddenActive = active.slice(visible.length)
    return { visible, hiddenActive }
  })

  const filteredPopoverServers = createMemo(() => {
    const q = searchQuery().trim().toLowerCase()
    const list = sortedServers()
    if (!q) {
      return {
        active: activeServers(),
        inactive: inactiveServers(),
      }
    }
    const matches = list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.title?.toLowerCase().includes(q) ?? false) ||
        s.target.toLowerCase().includes(q) ||
        s.source.toLowerCase().includes(q),
    )
    return {
      active: matches.filter((s) => s.status !== "disabled"),
      inactive: matches.filter((s) => s.status === "disabled"),
    }
  })

  const closeMenu = () => {
    setOpenMenu("none")
    setActiveAnchorEl(undefined)
    setSearchQuery("")
  }

  const togglePopover = (kind: "project" | "servers", anchorEl: HTMLElement | undefined) => {
    if (!anchorEl) return
    if (openMenu() === kind && activeAnchorEl() === anchorEl) {
      closeMenu()
      return
    }
    const width = kind === "servers" ? 344 : 268
    setAnchorPos(clampPopoverPosition(anchorEl.getBoundingClientRect(), width))
    setActiveAnchorEl(anchorEl)
    setOpenMenu(kind)
    if (kind === "servers") {
      setSearchQuery("")
      queueMicrotask(() => searchInputRef?.focus())
    }
  }

  // Track center zone width with ResizeObserver for Priority+ chip fitting
  onMount(() => {
    const measure = () => {
      if (centerRef) setCenterWidth(centerRef.clientWidth)
    }
    measure()
    if (centerRef && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure)
      observer.observe(centerRef)
      onCleanup(() => observer.disconnect())
    }
  })

  // Outside click, Escape key, and viewport resize handling while popover is open
  createEffect(() => {
    const menu = openMenu()
    if (menu === "none") return

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (popoverRef?.contains(target)) return
      if (activeAnchorEl()?.contains(target)) return
      closeMenu()
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        closeMenu()
      }
    }

    const onResize = () => {
      const anchor = activeAnchorEl()
      if (!anchor) return
      const width = menu === "servers" ? 344 : 268
      setAnchorPos(clampPopoverPosition(anchor.getBoundingClientRect(), width))
    }

    window.addEventListener("mousedown", onMouseDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("resize", onResize)
    onCleanup(() => {
      window.removeEventListener("mousedown", onMouseDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("resize", onResize)
    })
  })

  const badgeToneClass = () => {
    if (stats().failed > 0) return "mcpc-status-pill--failed"
    if (stats().needsAuth > 0 || stats().pending > 0) return "mcpc-status-pill--warning"
    if (stats().connected > 0) return "mcpc-status-pill--connected"
    return "mcpc-status-pill--idle"
  }

  const badgeText = () => {
    if (stats().failed > 0) return ctx.t("pill.failed", { count: stats().failed })
    if (stats().connected > 0) return ctx.t("pill.active", { count: stats().connected })
    return ctx.t("pill.none")
  }

  const triggerToggleServer = (server: ServerItemDto, dir: string) => {
    if (server.source === "console") {
      closeMenu()
      props.onOpenDialog(dir)
      return
    }
    void props.controller.toggleServer({
      server: props.server,
      directory: dir,
      name: server.name,
      enabled: server.status !== "connected",
      persist: persistMode(),
      scope: "project",
      config: server.config,
    })
  }

  const renderActiveChip = (server: ServerItemDto, dir: string) => {
    const isConnected = () => server.status === "connected"
    const isConsole = () => server.source === "console"
    const isBusy = () => props.controller.busyServer(server.name, props.server)

    const tooltip = () => {
      if (isConsole()) {
        return `${server.title || server.name} · managed by OpenCode Console`
      }
      if (server.status === "failed") {
        return `${server.name} failed${server.error ? `: ${server.error}` : ""} · click to retry`
      }
      if (server.status === "needs_auth") {
        return `${server.name} needs OAuth sign-in (/mcps)`
      }
      return `${server.name} (${server.source}) · click to disconnect`
    }

    return (
      <button
        type="button"
        class={`mcpc-chip mcpc-chip--${server.status}${isConsole() ? " mcpc-chip--console" : ""}${isBusy() ? " mcpc-chip--busy" : ""}`}
        disabled={isBusy()}
        title={tooltip()}
        onClick={() => triggerToggleServer(server, dir)}
      >
        <span class={`mcpc-chip-dot mcpc-chip-dot--${server.status}`} />
        <span class="mcpc-chip-label">{server.title || server.name}</span>
        <Show when={isConnected() && server.toolCount > 0}>
          <span class="mcpc-chip-tools">{server.toolCount}</span>
        </Show>
        <Show when={isConsole()}>
          <LockIcon />
        </Show>
      </button>
    )
  }

  const renderPopoverServerRow = (server: ServerItemDto, dir: string) => {
    const isConnected = () => server.status === "connected"
    const isPending = () => server.status === "pending"
    const isConsole = () => server.source === "console"
    const isBusy = () => props.controller.busyServer(server.name, props.server)

    const subtitle = () => {
      if (server.status === "failed") return server.error || "Connection failed"
      if (server.status === "needs_auth") return "Needs OAuth sign-in (/mcps)"
      if (isConsole()) return "Managed by OpenCode Console"
      if (isConnected() && server.toolCount > 0) return `${server.toolCount} tools · ${server.source}`
      return `${server.type} · ${server.source}`
    }

    return (
      <button
        type="button"
        class={`mcpc-pop-row${isConnected() ? " mcpc-pop-row--active" : ""}${server.status === "failed" ? " mcpc-pop-row--failed" : ""}`}
        disabled={isBusy()}
        onClick={() => triggerToggleServer(server, dir)}
      >
        <span class={`mcpc-chip-dot mcpc-chip-dot--${server.status}`} />
        <span class="mcpc-pop-row-info">
          <span class="mcpc-pop-row-name">{server.title || server.name}</span>
          <span class="mcpc-pop-row-sub">{subtitle()}</span>
        </span>
        <Show
          when={!isConsole()}
          fallback={
            <span class="mcpc-pop-row-badge">
              <LockIcon />
              <span>Console</span>
            </span>
          }
        >
          <span
            class={`mcpc-switch${isConnected() || isPending() ? " mcpc-switch--on" : ""}${isBusy() ? " mcpc-switch--busy" : ""}`}
            aria-hidden="true"
          >
            <span class="mcpc-switch-thumb" />
          </span>
        </Show>
      </button>
    )
  }

  const serversTriggerLabel = () => {
    const hiddenCount = chipLayout().hiddenActive.length
    const offCount = inactiveServers().length
    if (hiddenCount > 0) return `+${hiddenCount} active`
    if (activeServers().length === 0 && offCount > 0) return "Enable servers"
    if (offCount > 0) return "Servers"
    return "Servers"
  }

  const serversTriggerCount = () => {
    const hiddenCount = chipLayout().hiddenActive.length
    const offCount = inactiveServers().length
    if (hiddenCount > 0) return offCount > 0 ? `+${offCount}` : undefined
    return offCount > 0 ? `${offCount}` : undefined
  }

  return (
    <Show when={props.directory}>
      {(dir) => (
        <>
          <div class="mcpc-draft-bar">
            {/* Zone 1: Status & Project Scope */}
            <div class="mcpc-draft-left">
              <button
                ref={statusBtnRef}
                type="button"
                class={`mcpc-status-pill ${badgeToneClass()}${openMenu() === "servers" && activeAnchorEl() === statusBtnRef ? " mcpc-is-open" : ""}`}
                title="Toggle MCP servers for this project"
                onClick={() => togglePopover("servers", statusBtnRef)}
              >
                <span class="mcpc-status-pill-dot" />
                <span class="mcpc-bar-text">{badgeText()}</span>
              </button>

              <Show when={projectOptions().length > 0}>
                <span class="mcpc-vsep" aria-hidden="true" />
                <button
                  ref={projectBtnRef}
                  type="button"
                  class={`mcpc-bar-btn mcpc-project-btn${openMenu() === "project" ? " mcpc-is-open" : ""}`}
                  title={`Project scope: ${props.controller.serverLabel(props.server)} · ${shortenPath(dir())}`}
                  onClick={() => togglePopover("project", projectBtnRef)}
                >
                  <FolderIcon />
                  <span class="mcpc-project-label">{currentProjectLabel()}</span>
                  <ChevronUpDownIcon />
                </button>
              </Show>

              <span class="mcpc-vsep" aria-hidden="true" />
            </div>

            {/* Zone 2: Active Servers Only + Progressive Disclosure Popover Trigger */}
            <div ref={centerRef} class="mcpc-draft-center">
              <Show
                when={!props.controller.loading() || sortedServers().length > 0}
                fallback={<span class="mcpc-draft-empty">Loading MCP servers…</span>}
              >
                <For each={chipLayout().visible}>
                  {(server) => renderActiveChip(server, dir())}
                </For>

                <button
                  ref={serversBtnRef}
                  type="button"
                  class={`mcpc-bar-btn mcpc-more-btn${openMenu() === "servers" && activeAnchorEl() === serversBtnRef ? " mcpc-is-open" : ""}`}
                  title="Browse and toggle all MCP servers"
                  onClick={() => togglePopover("servers", serversBtnRef)}
                >
                  <Show when={chipLayout().hiddenActive.length === 0}>
                    <PlusIcon />
                  </Show>
                  <span class="mcpc-bar-text">{serversTriggerLabel()}</span>
                  <Show when={serversTriggerCount()}>
                    {(count) => <span class="mcpc-count-tag">{count()}</span>}
                  </Show>
                  <ChevronUpIcon
                    open={openMenu() === "servers" && activeAnchorEl() === serversBtnRef}
                  />
                </button>
              </Show>
            </div>

            {/* Zone 3: Mode Toggle & Full Manager */}
            <div class="mcpc-draft-right">
              <span class="mcpc-vsep" aria-hidden="true" />

              <div
                class="mcpc-mode-toggle"
                title={
                  persistMode()
                    ? ctx.t("panel.mode.tooltip.persist")
                    : ctx.t("panel.mode.tooltip.runtime")
                }
              >
                <button
                  type="button"
                  class={`mcpc-mode-btn${!persistMode() ? " mcpc-mode-btn--active" : ""}`}
                  onClick={() => setPersistMode(false)}
                >
                  <span class="mcpc-bar-text">{ctx.t("panel.mode.runtime")}</span>
                </button>
                <button
                  type="button"
                  class={`mcpc-mode-btn${persistMode() ? " mcpc-mode-btn--active" : ""}`}
                  onClick={() => setPersistMode(true)}
                >
                  <span class="mcpc-bar-text">{ctx.t("panel.mode.persist")}</span>
                </button>
              </div>

              <button
                type="button"
                class="mcpc-bar-btn mcpc-manage-btn"
                title="Open full MCP Control manager (Catalog, Presets, Hierarchy)"
                onClick={() => {
                  closeMenu()
                  props.onOpenDialog(dir())
                }}
              >
                <SlidersIcon />
                <span class="mcpc-bar-text">Manage</span>
              </button>
            </div>
          </div>

          {/* Upward Popover: Project Picker */}
          <Show when={openMenu() === "project"}>
            <Portal>
              <div
                ref={popoverRef}
                class="mcpc-popover mcpc-popover--projects"
                style={{
                  left: `${anchorPos().left}px`,
                  bottom: `${anchorPos().bottom}px`,
                }}
              >
                <div class="mcpc-pop-header-simple">
                  <span class="mcpc-pop-title">Project Scope</span>
                </div>
                <div class="mcpc-pop-list">
                  <For each={projectOptions()}>
                    {(opt) => {
                      const isSelected = () => isCurrent(opt)
                      return (
                        <button
                          type="button"
                          class={`mcpc-pop-row${isSelected() ? " mcpc-pop-row--selected" : ""}`}
                          onClick={() => {
                            props.onSelectDirectory(opt.directory, opt.server)
                            closeMenu()
                          }}
                        >
                          <FolderIcon />
                          <span class="mcpc-pop-row-info">
                            <span class="mcpc-pop-row-name">{opt.label}</span>
                            <span class="mcpc-pop-row-sub">
                              {opt.serverLabel ? `${opt.serverLabel} · ` : ""}
                              {shortenPath(opt.directory)}
                            </span>
                          </span>
                          <Show when={isSelected()}>
                            <span class="mcpc-pop-check">
                              <CheckIcon />
                            </span>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Portal>
          </Show>

          {/* Upward Popover: Searchable Multi-Toggle MCP Server Picker */}
          <Show when={openMenu() === "servers"}>
            <Portal>
              <div
                ref={popoverRef}
                class="mcpc-popover mcpc-popover--servers"
                style={{
                  left: `${anchorPos().left}px`,
                  bottom: `${anchorPos().bottom}px`,
                }}
              >
                <div class="mcpc-pop-search-wrap">
                  <SearchIcon />
                  <input
                    ref={searchInputRef}
                    type="text"
                    class="mcpc-pop-search"
                    placeholder={`Filter ${sortedServers().length} servers…`}
                    value={searchQuery()}
                    onInput={(e) => setSearchQuery(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        const all = [
                          ...filteredPopoverServers().active,
                          ...filteredPopoverServers().inactive,
                        ]
                        if (all.length === 1 && all[0].source !== "console") {
                          e.preventDefault()
                          triggerToggleServer(all[0], dir())
                        }
                      }
                    }}
                  />
                  <Show when={searchQuery().length > 0}>
                    <button
                      type="button"
                      class="mcpc-pop-clear"
                      title="Clear filter"
                      onClick={() => {
                        setSearchQuery("")
                        searchInputRef?.focus()
                      }}
                    >
                      ×
                    </button>
                  </Show>
                </div>

                <div class="mcpc-pop-list">
                  <Show when={filteredPopoverServers().active.length > 0}>
                    <div class="mcpc-pop-section">
                      Active ({filteredPopoverServers().active.length})
                    </div>
                    <For each={filteredPopoverServers().active}>
                      {(server) => renderPopoverServerRow(server, dir())}
                    </For>
                  </Show>

                  <Show when={filteredPopoverServers().inactive.length > 0}>
                    <div class="mcpc-pop-section">
                      Available ({filteredPopoverServers().inactive.length})
                    </div>
                    <For each={filteredPopoverServers().inactive}>
                      {(server) => renderPopoverServerRow(server, dir())}
                    </For>
                  </Show>

                  <Show
                    when={
                      filteredPopoverServers().active.length === 0 &&
                      filteredPopoverServers().inactive.length === 0
                    }
                  >
                    <div class="mcpc-pop-empty">
                      {searchQuery().trim()
                        ? `No servers matching "${searchQuery().trim()}"`
                        : "No MCP servers configured for this project"}
                    </div>
                  </Show>
                </div>

                <div class="mcpc-pop-footer">
                  <span class="mcpc-pop-footer-hint">
                    Mode: <strong>{persistMode() ? "Persist to project" : "Runtime only"}</strong>
                  </span>
                  <button
                    type="button"
                    class="mcpc-pop-footer-btn"
                    onClick={() => {
                      closeMenu()
                      props.onOpenDialog(dir())
                    }}
                  >
                    <SlidersIcon />
                    <span>Open Manager…</span>
                  </button>
                </div>
              </div>
            </Portal>
          </Show>
        </>
      )}
    </Show>
  )
}