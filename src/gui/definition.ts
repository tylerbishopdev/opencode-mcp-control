import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"

export const PrefsSchema = Schema.Struct({
  persistByDefault: Schema.Boolean,
  showComposerPill: Schema.Boolean,
  showDraftBar: Schema.Boolean,
  showTitlebarItem: Schema.Boolean,
  notifyOnFailure: Schema.Boolean,
})

export const definition = Plugin.define({
  stores: {
    prefs: Store.global(PrefsSchema, {
      persistByDefault: false,
      showComposerPill: true,
      showDraftBar: true,
      showTitlebarItem: true,
      notifyOnFailure: true,
    }),
  },
  i18n: {
    en: {
      title: "MCP Control",
      description:
        "Configure, toggle, and monitor hierarchical MCP servers across global, directory, project, and chat scopes.",
      "command.toggle": "Toggle MCP Control Panel",
      "command.settings": "Open MCP Control Settings",
      "command.add": "Add MCP Server",
      "menu.open": "MCP Control",
      "menubar.open": "MCP Control",
      "menubar.settings": "MCP Control Settings…",
      "panel.title": "MCP Control",
      "panel.refresh": "Refresh MCP status",
      "panel.settings": "MCP Settings",
      "panel.add": "Add server",
      "panel.mode.runtime": "Runtime",
      "panel.mode.persist": "Persist",
      "panel.mode.tooltip.runtime":
        "Toggles connect/disconnect immediately without editing opencode.jsonc",
      "panel.mode.tooltip.persist":
        "Toggles also write disabled state to this project's opencode.jsonc",
      "panel.empty": "No MCP servers match the current filter.",
      "panel.noSession": "Open a project or chat session to monitor its MCP servers.",
      "panel.tab.project": "Project",
      "panel.tab.active": "Active",
      "panel.tab.catalog": "Catalog",
      "panel.tab.presets": "Presets",
      "pill.none": "MCP: Off",
      "pill.active": "MCP: {{count}} on",
      "pill.failed": "MCP: {{count}} failed",
      "pill.title": "MCP Servers (Project & Chat)",
      "pill.openPanel": "Open MCP Control Panel",
      "pill.openSettings": "MCP Control Settings",
      "pill.mutedSuffix": "muted",
      "settings.section.behavior": "Behavior & Monitoring",
      "settings.section.global": "Global MCP Servers (~/.config/opencode/opencode.jsonc)",
      "settings.section.catalog": "Reusable MCP Server Catalog",
      "settings.section.hierarchy": "Configuration Hierarchy",
      "settings.persist": "Persist toggles to project opencode.jsonc",
      "settings.persist.desc":
        "When enabled, toggling a server also writes it to the active project's opencode.jsonc so future chats inherit the state.",
      "settings.pill": "Show composer status pill",
      "settings.pill.desc":
        "Display a quick-toggle MCP status pill above the chat composer.",
      "settings.draftBar": "Show New Chat MCP bar",
      "settings.draftBar.desc":
        "Display a compact project-tied MCP toggle bar at the bottom of new chat windows before sending the first prompt.",
      "settings.titlebar": "Show titlebar monitor button",
      "settings.titlebar.desc":
        "Display live connected MCP count and health in the window titlebar.",
      "settings.notify": "Notify on MCP connection errors",
      "settings.notify.desc":
        "Show a toast notification whenever an MCP server fails or needs authentication.",
      "status.connected": "Connected",
      "status.pending": "Connecting…",
      "status.disabled": "Disabled",
      "status.failed": "Failed",
      "status.needs_auth": "Needs auth",
      "dialog.addTitle": "Add MCP Server",
      "dialog.editTitle": "Edit MCP Server",
    },
  },
})
