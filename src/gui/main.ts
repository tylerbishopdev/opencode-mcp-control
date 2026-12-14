import type { Plugin } from "@opencode/plugin/gui"
import { MenubarItem } from "@opencode/plugin/gui/main"
import { McpControlIpc } from "./contract"

export const main: Plugin.MainSetup = (ctx) => {
  ctx.log.write("info", "mcp-control desktop main started", {
    version: ctx.app.version,
  })

  const provider = ctx.provide(McpControlIpc, {})

  ctx.add(
    MenubarItem,
    (): MenubarItem => ({
      menu: "view",
      id: "open-panel",
      label: ctx.t("menubar.open"),
      run: (focusedWindow) => {
        provider.emit("openPanel", {}, focusedWindow?.id)
      },
    }),
  )

  ctx.add(
    MenubarItem,
    (): MenubarItem => ({
      menu: "view",
      id: "open-settings",
      after: "open-panel",
      label: ctx.t("menubar.settings"),
      run: (focusedWindow) => {
        provider.emit("openSettings", {}, focusedWindow?.id)
      },
    }),
  )

  return () => {
    provider.dispose()
  }
}
