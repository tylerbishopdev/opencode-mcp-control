import { For, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { openServerDialog } from "./server-dialog"
import type { McpController } from "./state"

export function McpControlSettings(props: {
  readonly controller: McpController
  readonly highlight?: string
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  onMount(() => {
    void props.controller.refresh()
  })

  const snap = () => props.controller.snapshot()
  const prefs = () => ctx.stores.prefs.value

  const machine = () => {
    const label = props.controller.serverLabel()
    const host = snap()?.host?.hostname
    return host ? `${label} (${host})` : label
  }

  const revealPath = async (filePath: string) => {
    if (!props.controller.isRemote() && ctx.desktop && (await ctx.desktop.reveal(filePath))) return
    await ctx.system.copy(filePath)
    ctx.toast.show({ variant: "default", title: "Copied path", description: filePath })
  }

  return (
    <ui.SettingsLayout
      title={ctx.t("title")}
      description={`${ctx.t("description")} Editing config on ${machine()}; open a chat on another server to manage that machine.${snap()?.readOnly ? ` ${snap()?.readOnlyReason ?? ""}` : ""}`}
      actions={
        <div class="mcpc-inline-actions">
          <ui.Button
            size="small"
            variant="neutral"
            icon="refresh"
            busy={props.controller.loading()}
            onClick={() => void props.controller.refresh()}
          >
            Refresh
          </ui.Button>
          <ui.Button
            size="small"
            variant="contrast"
            icon="plus"
            onClick={() =>
              openServerDialog({
                ctx,
                controller: props.controller,
                directory: props.controller.defaultDirectory(),
                defaultScope: "catalog",
              })
            }
          >
            Add Server
          </ui.Button>
        </div>
      }
    >
      <ui.SettingsSection title={ctx.t("settings.section.behavior")}>
        <ui.SettingsRow
          id="persist-default"
          title={ctx.t("settings.persist")}
          description={ctx.t("settings.persist.desc")}
        >
          <ui.Switch
            label={ctx.t("settings.persist")}
            hideLabel
            checked={prefs().persistByDefault}
            onChange={(checked) =>
              ctx.stores.prefs.update((draft) => {
                draft.persistByDefault = checked
                return undefined
              })
            }
          />
        </ui.SettingsRow>

        <ui.SettingsRow
          id="composer-pill"
          title={ctx.t("settings.pill")}
          description={ctx.t("settings.pill.desc")}
        >
          <ui.Switch
            label={ctx.t("settings.pill")}
            hideLabel
            checked={prefs().showComposerPill}
            onChange={(checked) =>
              ctx.stores.prefs.update((draft) => {
                draft.showComposerPill = checked
                return undefined
              })
            }
          />
        </ui.SettingsRow>

        <ui.SettingsRow
          id="draft-bar"
          title={ctx.t("settings.draftBar")}
          description={ctx.t("settings.draftBar.desc")}
        >
          <ui.Switch
            label={ctx.t("settings.draftBar")}
            hideLabel
            checked={prefs().showDraftBar}
            onChange={(checked) =>
              ctx.stores.prefs.update((draft) => {
                draft.showDraftBar = checked
                return undefined
              })
            }
          />
        </ui.SettingsRow>

        <ui.SettingsRow
          id="titlebar-item"
          title={ctx.t("settings.titlebar")}
          description={ctx.t("settings.titlebar.desc")}
        >
          <ui.Switch
            label={ctx.t("settings.titlebar")}
            hideLabel
            checked={prefs().showTitlebarItem}
            onChange={(checked) =>
              ctx.stores.prefs.update((draft) => {
                draft.showTitlebarItem = checked
                return undefined
              })
            }
          />
        </ui.SettingsRow>

        <ui.SettingsRow
          id="failure-notify"
          title={ctx.t("settings.notify")}
          description={ctx.t("settings.notify.desc")}
        >
          <ui.Switch
            label={ctx.t("settings.notify")}
            hideLabel
            checked={prefs().notifyOnFailure}
            onChange={(checked) =>
              ctx.stores.prefs.update((draft) => {
                draft.notifyOnFailure = checked
                return undefined
              })
            }
          />
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={ctx.t("settings.section.global")}
        footer={
          <Show when={snap()?.globalConfigPath}>
            {(p) => (
              <div class="mcpc-inline-actions">
                <ui.Button size="small" variant="ghost" icon="folder" onClick={() => void revealPath(p())}>
                  Reveal global opencode.jsonc
                </ui.Button>
                <ui.Button
                  size="small"
                  variant="ghost"
                  icon="plus"
                  onClick={() =>
                    openServerDialog({
                      ctx,
                      controller: props.controller,
                      directory: props.controller.defaultDirectory(),
                      defaultScope: "global",
                    })
                  }
                >
                  Add Global Server
                </ui.Button>
              </div>
            )}
          </Show>
        }
      >
        <Show
          when={(snap()?.globalServers.length ?? 0) > 0}
          fallback={
            <ui.SettingsRow
              title="No global MCP servers configured"
              description="Best practice: keep global MCP config minimal and scope servers to directory or project opencode.jsonc files."
            />
          }
        >
          <For each={snap()?.globalServers ?? []}>
            {(server) => (
              <ui.SettingsRow
                id={`global-${server.name}`}
                title={`${server.name} (${server.status})`}
                description={server.target || server.type}
              >
                <div class="mcpc-inline-actions">
                  <ui.Switch
                    label={`Global default for ${server.name}`}
                    hideLabel
                    checked={!server.configDisabled}
                    disabled={props.controller.busyServer(server.name)}
                    onChange={(checked) =>
                      void props.controller.toggleServer({
                        directory: snap()?.directory ?? props.controller.defaultDirectory() ?? "",
                        name: server.name,
                        enabled: checked,
                        persist: true,
                        scope: "global",
                        config: server.config,
                      })
                    }
                  />
                  <ui.IconButton
                    icon="trash"
                    label={`Remove ${server.name} from global config`}
                    variant="ghost"
                    size="small"
                    onClick={async () => {
                      const ok = await ctx.dialogs.confirm({
                        title: `Remove ${server.name} from global opencode.jsonc?`,
                        description: "It will remain available in your reusable catalog if saved there.",
                        confirm: "Remove",
                        danger: true,
                      })
                      if (ok) {
                        await props.controller.removeConfigServer({
                          scope: "global",
                          name: server.name,
                        })
                      }
                    }}
                  />
                </div>
              </ui.SettingsRow>
            )}
          </For>
        </Show>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={ctx.t("settings.section.catalog")}
        footer={
          <Show when={snap()?.catalogPath}>
            {(p) => (
              <div class="mcpc-inline-actions">
                <ui.Button size="small" variant="ghost" icon="folder" onClick={() => void revealPath(p())}>
                  Reveal mcp-catalog.json
                </ui.Button>
                <ui.Button
                  size="small"
                  variant="ghost"
                  icon="plus"
                  onClick={() =>
                    openServerDialog({
                      ctx,
                      controller: props.controller,
                      directory: props.controller.defaultDirectory(),
                      defaultScope: "catalog",
                    })
                  }
                >
                  Add Catalog Entry
                </ui.Button>
              </div>
            )}
          </Show>
        }
      >
        <For
          each={snap()?.catalog ?? []}
          fallback={
            <ui.SettingsRow
              title="Catalog is empty"
              description="Save frequently used MCP server definitions here to attach them into any project or chat in one click."
            />
          }
        >
          {(entry) => (
            <ui.SettingsRow
              id={`catalog-${entry.name}`}
              title={`${entry.name} (${entry.type})`}
              description={entry.description || entry.target}
            >
              <div class="mcpc-inline-actions">
                <ui.IconButton
                  icon="edit"
                  label={`Edit ${entry.name}`}
                  variant="ghost"
                  size="small"
                  onClick={() =>
                    openServerDialog({
                      ctx,
                      controller: props.controller,
                      directory: props.controller.defaultDirectory(),
                      defaultScope: "catalog",
                      initial: {
                        name: entry.name,
                        description: entry.description,
                        tags: entry.tags,
                        config: entry.config,
                      },
                    })
                  }
                />
                <ui.IconButton
                  icon="trash"
                  label={`Delete ${entry.name}`}
                  variant="ghost"
                  size="small"
                  onClick={async () => {
                    const ok = await ctx.dialogs.confirm({
                      title: `Delete ${entry.name} from catalog?`,
                      description: "Existing project opencode.jsonc files will not be modified.",
                      confirm: "Delete",
                      danger: true,
                    })
                    if (ok) {
                      await props.controller.removeCatalogServer(entry.name)
                    }
                  }}
                />
              </div>
            </ui.SettingsRow>
          )}
        </For>
      </ui.SettingsSection>

      <ui.SettingsSection title={ctx.t("settings.section.hierarchy")}>
        <ui.SettingsRow
          id="hierarchy-info"
          title="Hierarchical Resolution Order"
          description="Global (~/.config/opencode/opencode.jsonc) → Workspace Group Directory (e.g. ~/projects/work/opencode.jsonc) → Project (<repo>/opencode.jsonc) → Runtime & Chat Overrides."
        />
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}
