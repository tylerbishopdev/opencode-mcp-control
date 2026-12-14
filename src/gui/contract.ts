import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

export const McpControlIpc = Ipc.define({
  id: "mcp-control.window",
  methods: {},
  events: {
    openPanel: Schema.Struct({}),
    openSettings: Schema.Struct({}),
  },
})
