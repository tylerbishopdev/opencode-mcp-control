import { createSignal, Show } from "solid-js"
import type { McpServerConfigDto } from "../rpc"
import type { McpController, McpSetupCtx } from "./state"

export interface ServerDialogOptions {
  ctx: McpSetupCtx
  controller: McpController
  /** Target OpenCode server host key; defaults to the controller's active server. */
  server?: string
  directory?: string
  defaultScope: "project" | "global" | "catalog"
  initial?: {
    name: string
    description?: string
    tags?: string[]
    config: McpServerConfigDto
  }
}

function parseKeyValueLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const sep = trimmed.includes("=") ? "=" : ":"
    const idx = trimmed.indexOf(sep)
    if (idx <= 0) continue
    const key = trimmed.slice(0, idx).trim()
    const val = trimmed.slice(idx + 1).trim()
    if (key) out[key] = val
  }
  return out
}

function formatKeyValueLines(map?: Record<string, string>): string {
  if (!map) return ""
  return Object.entries(map)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")
}

export function openServerDialog(opts: ServerDialogOptions): void {
  const { ctx, controller, directory, defaultScope, initial } = opts
  const server = opts.server ?? controller.activeServer()
  const ui = ctx.ui

  ctx.dialogs.open((dialog) => {
    const [name, setName] = createSignal(initial?.name ?? "")
    const [transport, setTransport] = createSignal<"remote" | "local">(
      initial?.config.type ?? "remote",
    )
    const [scope, setScope] = createSignal<"project" | "global" | "catalog">(defaultScope)
    const [url, setUrl] = createSignal(
      initial?.config.type === "remote" ? initial.config.url : "",
    )
    const [useOauth, setUseOauth] = createSignal(
      initial?.config.type === "remote" ? initial.config.oauth !== false : true,
    )
    const [headersText, setHeadersText] = createSignal(
      initial?.config.type === "remote" ? formatKeyValueLines(initial.config.headers) : "",
    )
    const [commandText, setCommandText] = createSignal(
      initial?.config.type === "local" ? initial.config.command.join(" ") : "",
    )
    const [cwd, setCwd] = createSignal(
      initial?.config.type === "local" ? (initial.config.cwd ?? "") : "",
    )
    const [envText, setEnvText] = createSignal(
      initial?.config.type === "local" ? formatKeyValueLines(initial.config.environment) : "",
    )
    const [startEnabled, setStartEnabled] = createSignal(
      initial ? initial.config.disabled !== true : true,
    )
    const [alsoCatalog, setAlsoCatalog] = createSignal(defaultScope !== "catalog")
    const [description, setDescription] = createSignal(initial?.description ?? "")
    const [tagsText, setTagsText] = createSignal((initial?.tags ?? []).join(", "))
    const [saving, setSaving] = createSignal(false)
    const [formError, setFormError] = createSignal<string | undefined>(undefined)

    const onSave = async () => {
      const serverName = name().trim()
      if (!serverName) {
        setFormError("Server name is required (e.g. context7, stripe, postgres).")
        return
      }

      let config: McpServerConfigDto
      if (transport() === "remote") {
        const trimmedUrl = url().trim()
        if (!trimmedUrl) {
          setFormError("Remote server URL is required.")
          return
        }
        const headers = parseKeyValueLines(headersText())
        config = {
          type: "remote",
          url: trimmedUrl,
          ...(useOauth() ? {} : { oauth: false }),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(scope() !== "catalog" ? { disabled: !startEnabled() } : {}),
        }
      } else {
        const parts = commandText()
          .trim()
          .split(/\s+/)
          .filter(Boolean)
        if (parts.length === 0) {
          setFormError("Local server command is required (e.g. npx -y @modelcontextprotocol/server-everything).")
          return
        }
        const environment = parseKeyValueLines(envText())
        config = {
          type: "local",
          command: parts,
          ...(cwd().trim() ? { cwd: cwd().trim() } : {}),
          ...(Object.keys(environment).length > 0 ? { environment } : {}),
          ...(scope() !== "catalog" ? { disabled: !startEnabled() } : {}),
        }
      }

      const tags = tagsText()
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)

      setSaving(true)
      setFormError(undefined)
      try {
        if (scope() === "catalog") {
          await controller.upsertCatalogServer({
            server,
            name: serverName,
            description: description().trim(),
            tags,
            config,
          })
        } else {
          await controller.upsertConfigServer({
            server,
            directory,
            scope: scope() as "project" | "global",
            name: serverName,
            config,
            alsoSaveToCatalog: alsoCatalog(),
            description: description().trim(),
            tags,
          })
        }
        dialog.close()
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err))
      } finally {
        setSaving(false)
      }
    }

    const scopeOptions: Array<{ value: "project" | "global" | "catalog"; label: string }> = [
      ...(directory ? [{ value: "project" as const, label: "Project opencode.jsonc" }] : []),
      { value: "global", label: "Global ~/.config/opencode/opencode.jsonc" },
      { value: "catalog", label: "Reusable Catalog only (mcp-catalog.json)" },
    ]

    return (
      <ui.Dialog
        title={initial ? ctx.t("dialog.editTitle") : ctx.t("dialog.addTitle")}
        description={`Writes to config on ${controller.serverLabel(server)}. Use {env:VAR_NAME} for secrets and ~/ for home paths so entries work on every machine.`}
        size="normal"
        footer={
          <div class="mcpc-dialog-footer">
            <ui.Button variant="ghost" onClick={dialog.close} disabled={saving()}>
              Cancel
            </ui.Button>
            <ui.Button variant="contrast" busy={saving()} onClick={() => void onSave()}>
              Save Server
            </ui.Button>
          </div>
        }
      >
        <div class="mcpc-form">
          <Show when={formError()}>
            {(msg) => <div class="mcpc-card-error">{msg()}</div>}
          </Show>

          <ui.TextInput
            label="Server Name"
            placeholder="e.g. context7, stripe, internal-docs"
            value={name()}
            onInput={setName}
            disabled={!!initial}
            autofocus={!initial}
          />

          <div class="mcpc-form-row">
            <span class="mcpc-form-label">Target Location</span>
            <ui.Select
              label="Target Location"
              options={scopeOptions}
              value={scope()}
              onChange={setScope}
            />
          </div>

          <div class="mcpc-form-row">
            <span class="mcpc-form-label">Transport</span>
            <ui.Select
              label="Transport"
              options={[
                { value: "remote", label: "Remote (Streamable HTTP / OAuth)" },
                { value: "local", label: "Local (stdio command)" },
              ]}
              value={transport()}
              onChange={setTransport}
            />
          </div>

          <Show
            when={transport() === "remote"}
            fallback={
              <>
                <ui.TextInput
                  label="Command"
                  placeholder="npx -y @modelcontextprotocol/server-everything"
                  value={commandText()}
                  onInput={setCommandText}
                />
                <ui.TextInput
                  label="Working Directory (optional)"
                  placeholder="Defaults to active workspace"
                  value={cwd()}
                  onInput={setCwd}
                />
                <div class="mcpc-form-row">
                  <span class="mcpc-form-label">Environment Variables (KEY=VALUE per line)</span>
                  <textarea
                    class="mcpc-textarea"
                    placeholder={"API_KEY={env:MY_API_KEY}\nLOG_LEVEL=info"}
                    value={envText()}
                    onInput={(e) => setEnvText(e.currentTarget.value)}
                  />
                </div>
              </>
            }
          >
            <ui.TextInput
              label="Endpoint URL"
              type="url"
              placeholder="https://mcp.example.com/mcp"
              value={url()}
              onInput={setUrl}
            />
            <ui.Switch
              label="Use OAuth (recommended for remote servers)"
              description="Turn off only when authenticating strictly via custom headers / API keys."
              checked={useOauth()}
              onChange={setUseOauth}
            />
            <div class="mcpc-form-row">
              <span class="mcpc-form-label">Headers (Header=Value per line, optional)</span>
              <textarea
                class="mcpc-textarea"
                placeholder={"Authorization=Bearer {env:MY_API_KEY}"}
                value={headersText()}
                onInput={(e) => setHeadersText(e.currentTarget.value)}
              />
            </div>
          </Show>

          <ui.TextInput
            label="Description (optional)"
            placeholder="Short note about what this MCP provides"
            value={description()}
            onInput={setDescription}
          />

          <ui.TextInput
            label="Tags (comma-separated, optional)"
            placeholder="web, deploy, docs"
            value={tagsText()}
            onInput={setTagsText}
          />

          <Show when={scope() !== "catalog"}>
            <ui.Switch
              label="Enable immediately"
              description="Uncheck to save with disabled: true so you can toggle it on later."
              checked={startEnabled()}
              onChange={setStartEnabled}
            />
            <ui.Switch
              label="Also save to Reusable Catalog"
              description="Makes this server one-click attachable in any future project."
              checked={alsoCatalog()}
              onChange={setAlsoCatalog}
            />
          </Show>
        </div>
      </ui.Dialog>
    )
  })
}
