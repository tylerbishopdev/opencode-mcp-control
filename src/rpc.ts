import { Rpc } from "@opencode/plugin/rpc"

export type McpServerStatusKind =
  | "connected"
  | "pending"
  | "disabled"
  | "failed"
  | "needs_auth"

export type McpConfigScope = "global" | "ancestor" | "project" | "console" | "runtime"

export interface McpLocalConfigDto {
  type: "local"
  command: string[]
  cwd?: string
  environment?: Record<string, string>
  disabled?: boolean
  codemode?: boolean
  pool?: boolean
  protocol?: "auto" | "legacy" | "2026-07-28"
}

export interface McpRemoteConfigDto {
  type: "remote"
  url: string
  headers?: Record<string, string>
  oauth?: false | Record<string, unknown>
  disabled?: boolean
  codemode?: boolean
  pool?: boolean
  protocol?: "auto" | "legacy" | "2026-07-28"
}

export type McpServerConfigDto = McpLocalConfigDto | McpRemoteConfigDto

export interface ConfigSourceDto {
  path: string
  scope: "global" | "ancestor" | "project"
  exists: boolean
  serverNames: string[]
}

export interface ServerItemDto {
  name: string
  title?: string
  status: McpServerStatusKind
  error?: string
  integrationID?: string
  type: "local" | "remote" | "unknown"
  target: string
  configDisabled: boolean
  source: McpConfigScope
  sourcePath?: string
  chatMuted: boolean
  toolCount: number
  codemode: boolean
  config?: McpServerConfigDto
}

export interface CatalogServerDto {
  name: string
  description: string
  tags: string[]
  type: "local" | "remote"
  target: string
  attached: boolean
  config: McpServerConfigDto
}

export interface PresetDto {
  id: string
  name: string
  description: string
  servers: string[]
}

export interface HostInfoDto {
  hostname: string
  home: string
  platform: string
}

export interface SnapshotOutput {
  /** Desktop host key of the OpenCode server this snapshot came from (stamped client-side). */
  server?: string
  /** Machine that evaluated the snapshot. Absent when the plugin is not installed on that server. */
  host?: HostInfoDto
  /** True when the target server lacks this plugin's server part: live status only, no config edits. */
  readOnly?: boolean
  readOnlyReason?: string
  directory: string
  globalConfigPath: string
  projectConfigPath: string
  catalogPath: string
  configSources: ConfigSourceDto[]
  servers: ServerItemDto[]
  globalServers: ServerItemDto[]
  catalog: CatalogServerDto[]
  presets: PresetDto[]
  sessionID?: string
  mutedInChat: string[]
}

const anyObjectSchema = {
  type: "object",
  additionalProperties: true,
} as const

export const McpControl = Rpc.define({
  id: "mcp-control",
  methods: {
    snapshot: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          sessionID: { type: "string" },
        },
        additionalProperties: false,
      },
      output: anyObjectSchema,
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    setChatMute: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          name: { type: "string" },
          muted: { type: "boolean" },
        },
        required: ["sessionID", "name", "muted"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          mutedInChat: { type: "array", items: { type: "string" } },
        },
        required: ["sessionID", "mutedInChat"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    persistServerToggle: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          scope: { type: "string", enum: ["project", "global"] },
          name: { type: "string" },
          enabled: { type: "boolean" },
          config: anyObjectSchema,
        },
        required: ["scope", "name", "enabled"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          configPath: { type: "string" },
          name: { type: "string" },
          enabled: { type: "boolean" },
        },
        required: ["configPath", "name", "enabled"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    upsertConfigServer: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          scope: { type: "string", enum: ["project", "global"] },
          name: { type: "string" },
          config: anyObjectSchema,
          alsoSaveToCatalog: { type: "boolean" },
          description: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
        },
        required: ["scope", "name", "config"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          configPath: { type: "string" },
          name: { type: "string" },
        },
        required: ["configPath", "name"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    removeConfigServer: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          scope: { type: "string", enum: ["project", "global"] },
          name: { type: "string" },
        },
        required: ["scope", "name"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          configPath: { type: "string" },
          name: { type: "string" },
        },
        required: ["configPath", "name"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    upsertCatalogServer: {
      input: {
        type: "object",
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
          config: anyObjectSchema,
        },
        required: ["name", "config"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          name: { type: "string" },
          catalogPath: { type: "string" },
        },
        required: ["name", "catalogPath"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    removeCatalogServer: {
      input: {
        type: "object",
        properties: {
          name: { type: "string" },
        },
        required: ["name"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          name: { type: "string" },
          catalogPath: { type: "string" },
        },
        required: ["name", "catalogPath"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    applyPreset: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          servers: { type: "array", items: { type: "string" } },
          persist: { type: "boolean" },
          enable: { type: "boolean" },
        },
        required: ["servers", "persist", "enable"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          applied: { type: "array", items: { type: "string" } },
          configPath: { type: "string" },
        },
        required: ["applied"],
        additionalProperties: false,
      },
      errors: {
        failed: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
  },
  events: {
    changed: {
      schema: {
        type: "object",
        properties: {
          reason: { type: "string" },
          server: { type: "string" },
          directory: { type: "string" },
        },
        required: ["reason"],
        additionalProperties: false,
      },
    },
  },
})
