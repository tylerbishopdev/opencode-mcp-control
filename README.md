# opencode-mcp-control

A full-stack **OpenCode V2** plugin (Server + RPC + Desktop GUI) for configuring, toggling, and monitoring hierarchical MCP servers across **global**, **directory**, **project**, and **chat** scopes.

Keep your global `opencode.jsonc` lean so every session starts with minimal tool overhead, while giving yourself one-click MCP control whenever you open a new chat, switch projects, or work inside an existing session.

## Features

- **Composer Status Pill**: Live active server count (`MCP: N on` / `MCP: Off`) right above the chat composer. Click to inspect server status and toggle any server ON/OFF without leaving the chat.
- **New Chat / Draft MCP Bar**: Appears at the bottom of new chat (`/new-session`) and Home screens, tied to your selected project, with inline clickable toggle chips and a **Manage** modal so you can choose MCPs *before* sending the first prompt.
- **Live Monitor Side Panel** (`⌘⇧M` / `Ctrl+Shift+M`, `/mcp-control`, Titlebar pill, or **View → MCP Control**):
  - Real-time connection status (`Connected`, `Connecting…`, `Disabled`, `Needs Auth`, `Failed`), tool counts, and config scope badges (`global`, `ancestor`, `project`, `console`, `runtime`).
  - **Runtime vs. Persist toggle**: Connect/disconnect at runtime without touching config files, or persist `disabled` directly into the active project's `opencode.jsonc` (preserving JSONC comments via `jsonc-parser`).
  - **Per-Chat Mute**: Mute a connected server's tools and `<mcp_instructions>` for *this chat only* via session permission rules without disconnecting it for other chats in the same project.
  - **Config Hierarchy Inspector**: View every `opencode.jsonc` discovered from global down to the active project and reveal files in your file manager.
  - **Reusable Catalog & Starter Presets**: Store reusable server definitions in `~/.config/opencode/mcp-catalog.json` and attach them into any project or new chat in one click.
  - **Add Server Dialog**: Add remote (Streamable HTTP / OAuth / headers) or local (stdio command / cwd / env) MCP servers to Project, Global, or Catalog.
- **Native Desktop Settings Page** (**Settings → MCP Control**): Configure default Runtime/Persist behavior, UI toggles, global `opencode.jsonc` servers, and CRUD management for your reusable MCP catalog.

## Installation (OpenCode V2)

Install directly from GitHub on any machine running OpenCode V2:

```sh
opencode plugin add github:tylerbishopdev/opencode-mcp-control
```

To automatically follow updates on `main`:

```sh
opencode plugin add github:tylerbishopdev/opencode-mcp-control#main
```

Or add it manually to your global `~/.config/opencode/opencode.jsonc` (configure globally so OpenCode Desktop loads the GUI in every window):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "github:tylerbishopdev/opencode-mcp-control#main",
  ],
}
```

OpenCode watches config files and hot-reloads plugins automatically — no restart required.

## Recommended Hierarchical Config Layout

1. **Global (`~/.config/opencode/opencode.jsonc`)**: Keep minimal. Load global plugins like `opencode-mcp-control` and only universal utilities (set `"disabled": true` by default).
2. **Workspace Group Directories (`~/projects/work/opencode.jsonc`, etc.)**: Define domain-specific MCP servers with `"disabled": true` so every repo inside inherits them without paying context overhead until enabled.
3. **Project Root (`<repo>/opencode.jsonc`)**: Enable only the specific servers that repository needs. *(Note: OpenCode V2 replaces the entire `mcp.servers.<name>` object on override, so include `type` plus `url` or `command`.)*
4. **Reusable Catalog (`~/.config/opencode/mcp-catalog.json`)**: Optional machine-local catalog of your favorite MCP servers and starter presets. See [`examples/mcp-catalog.example.json`](examples/mcp-catalog.example.json) for the schema.

> **Secrets best practice**: Never store plaintext API keys in `opencode.jsonc` or `mcp-catalog.json`. Use `{env:VAR_NAME}` references for headers and environment variables, or rely on OpenCode's built-in OAuth support for remote servers.

## Multiple OpenCode Servers (this Mac + remote machines)

OpenCode Desktop can show sessions from several servers at once: its own background server (`sidecar`) and any remote server you add (for example a home machine). MCP servers, config files, OAuth sign-ins, and `{env:...}` values all belong to **the machine that runs the session**, so MCP Control always targets the routed session's server:

- Every panel, composer pill, titlebar item, and toggle uses that session's server client, not the desktop's sidecar. Remote targets show a machine badge (`MCP (3) · DOGEJO`).
- On New Chat / Home, the project picker lists projects from every connected server and labels them by machine. Picking one moves the draft bar to that server.
- Snapshots are keyed by `server + directory`, so identical paths on two machines (e.g. `/Users/you/...`) never mix.
- If a server doesn't run this plugin's server part, the panel falls back to **live status and runtime connect/disconnect** through core APIs and marks the target read-only. Add the plugin to that machine's global `opencode.jsonc` to edit its config and catalog.

Recommended setup for more than one machine:

1. Install the plugin in the **global** `opencode.jsonc` on every machine (same `github:...#main` ref).
2. Keep one `mcp-catalog.json` and sync it across machines (dotfiles repo, iCloud, or similar). Write home paths as `~/...` or `{home}/...`. The server resolves them on the machine that applies the entry.
3. Keep secrets as `{env:VAR}` and provide those variables on each machine. OAuth sign-ins are per machine and per server name, so run `/mcps` in a session on that machine.
4. Use the same server names on each machine so presets and muted-in-chat rules apply everywhere.

## Keyboard Shortcuts & Entry Points

| Action | Shortcut / Location |
| --- | --- |
| Toggle MCP Control Panel / Draft Modal | `⌘⇧M` (`Ctrl+Shift+M`) or `/mcp-control` |
| Quick Toggle in Active Chat | Composer Pill above prompt input |
| Quick Toggle in New Chat / Home | Bottom MCP Bar + Titlebar `MCP` button |
| Settings & Catalog Manager | **Settings → MCP Control** or **View → MCP Control Settings…** |

## Development

```sh
git clone https://github.com/tylerbishopdev/opencode-mcp-control.git
cd opencode-mcp-control
npm install
npm run typecheck
npm run bundle:gui
```

For live GUI development against a local OpenCode Desktop instance, point `~/.config/opencode/opencode.jsonc` `"plugins"` to your local clone path and run:

```sh
npm run watch
```

Every rebuild of `dist/gui-experimental.cjs` hot-reloads in OpenCode Desktop automatically.

> **Publishing note**: Keep `dist/gui-experimental.cjs` updated and committed before pushing to GitHub so `opencode plugin add github:...` installs the prebuilt GUI bundle without requiring a local build step.

## License

[MIT](LICENSE)
