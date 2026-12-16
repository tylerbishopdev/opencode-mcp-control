import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { applyEdits, modify, parse, type FormattingOptions } from "jsonc-parser"
import type {
  ConfigSourceDto,
  McpServerConfigDto,
  PresetDto,
} from "./rpc.js"

const JSONC_FORMATTING: FormattingOptions = {
  tabSize: 2,
  insertSpaces: true,
  eol: "\n",
}

export interface CatalogFile {
  version: number
  presets: PresetDto[]
  servers: Record<
    string,
    {
      description?: string
      tags?: string[]
      config: McpServerConfigDto
    }
  >
}

export interface DiscoveredServerConfig {
  config: McpServerConfigDto
  scope: "global" | "ancestor" | "project"
  sourcePath: string
}

export function getGlobalConfigDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  if (xdg && xdg.trim().length > 0) {
    return path.join(xdg, "opencode")
  }
  return path.join(os.homedir(), ".config", "opencode")
}

export function getGlobalConfigPath(): string {
  const dir = getGlobalConfigDir()
  const jsonc = path.join(dir, "opencode.jsonc")
  const json = path.join(dir, "opencode.json")
  if (existsSync(jsonc)) return jsonc
  if (existsSync(json)) return json
  return jsonc
}

export function getCatalogPath(): string {
  return path.join(getGlobalConfigDir(), "mcp-catalog.json")
}

export function resolveProjectConfigPath(directory: string): string {
  const directJsonc = path.join(directory, "opencode.jsonc")
  const directJson = path.join(directory, "opencode.json")
  const nestedJsonc = path.join(directory, ".opencode", "opencode.jsonc")
  const nestedJson = path.join(directory, ".opencode", "opencode.json")
  if (existsSync(nestedJsonc)) return nestedJsonc
  if (existsSync(nestedJson)) return nestedJson
  if (existsSync(directJsonc)) return directJsonc
  if (existsSync(directJson)) return directJson
  return directJsonc
}

async function readJsoncObject(filePath: string): Promise<Record<string, unknown> | undefined> {
  if (!existsSync(filePath)) return undefined
  try {
    const raw = await readFile(filePath, "utf8")
    const parsed = parse(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    return undefined
  }
  return undefined
}

function extractMcpServers(doc: Record<string, unknown> | undefined): Record<string, McpServerConfigDto> {
  if (!doc) return {}
  const mcp = doc.mcp
  if (!mcp || typeof mcp !== "object" || Array.isArray(mcp)) return {}
  const servers = (mcp as Record<string, unknown>).servers
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return {}

  const out: Record<string, McpServerConfigDto> = {}
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue
    const candidate = value as Record<string, unknown>
    if (candidate.type === "remote" && typeof candidate.url === "string") {
      out[name] = candidate as unknown as McpServerConfigDto
    } else if (candidate.type === "local" && Array.isArray(candidate.command)) {
      out[name] = candidate as unknown as McpServerConfigDto
    }
  }
  return out
}

function ancestorDirsFromRoot(targetDir: string): string[] {
  const normalized = path.resolve(targetDir)
  const dirs: string[] = []
  let current = normalized
  while (true) {
    dirs.unshift(current)
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return dirs
}

/**
 * Mirrors OpenCode V2's exact config discovery order:
 * 1. Global ~/.config/opencode/opencode.json(c)
 * 2. Direct opencode.json(c) from filesystem root down to targetDir
 * 3. .opencode/opencode.json(c) from filesystem root down to targetDir
 */
export async function discoverConfigHierarchy(targetDir: string): Promise<{
  sources: ConfigSourceDto[]
  effectiveServers: Map<string, DiscoveredServerConfig>
  globalServers: Map<string, DiscoveredServerConfig>
}> {
  const resolvedTarget = path.resolve(targetDir)
  const globalPath = getGlobalConfigPath()
  const sources: ConfigSourceDto[] = []
  const effectiveServers = new Map<string, DiscoveredServerConfig>()
  const globalServers = new Map<string, DiscoveredServerConfig>()

  const applyDoc = async (filePath: string, scope: "global" | "ancestor" | "project") => {
    const doc = await readJsoncObject(filePath)
    if (!doc) return
    const servers = extractMcpServers(doc)
    sources.push({
      path: filePath,
      scope,
      exists: true,
      serverNames: Object.keys(servers).sort(),
    })
    for (const [name, config] of Object.entries(servers)) {
      const entry: DiscoveredServerConfig = { config, scope, sourcePath: filePath }
      effectiveServers.set(name, entry)
      if (scope === "global") {
        globalServers.set(name, entry)
      }
    }
  }

  // 1. Global
  await applyDoc(globalPath, "global")

  const chain = ancestorDirsFromRoot(resolvedTarget)

  // 2. Direct opencode.json(c)
  for (const dir of chain) {
    const scope: "ancestor" | "project" = dir === resolvedTarget ? "project" : "ancestor"
    for (const filename of ["opencode.json", "opencode.jsonc"]) {
      const candidate = path.join(dir, filename)
      if (path.resolve(candidate) === path.resolve(globalPath)) continue
      if (existsSync(candidate)) {
        await applyDoc(candidate, scope)
      }
    }
  }

  // 3. Nested .opencode/opencode.json(c) (higher precedence than direct files)
  for (const dir of chain) {
    const scope: "ancestor" | "project" = dir === resolvedTarget ? "project" : "ancestor"
    for (const filename of ["opencode.json", "opencode.jsonc"]) {
      const candidate = path.join(dir, ".opencode", filename)
      if (path.resolve(candidate) === path.resolve(globalPath)) continue
      if (existsSync(candidate)) {
        await applyDoc(candidate, scope)
      }
    }
  }

  return { sources, effectiveServers, globalServers }
}

export async function readCatalog(): Promise<CatalogFile> {
  const catalogPath = getCatalogPath()
  const fallback: CatalogFile = { version: 1, presets: [], servers: {} }
  if (!existsSync(catalogPath)) return fallback
  try {
    const raw = await readFile(catalogPath, "utf8")
    const parsed = parse(raw) as Partial<CatalogFile> | undefined
    if (!parsed || typeof parsed !== "object") return fallback
    return {
      version: typeof parsed.version === "number" ? parsed.version : 1,
      presets: Array.isArray(parsed.presets) ? parsed.presets : [],
      servers: parsed.servers && typeof parsed.servers === "object" ? parsed.servers : {},
    }
  } catch {
    return fallback
  }
}

export async function writeCatalog(catalog: CatalogFile): Promise<string> {
  const catalogPath = getCatalogPath()
  await mkdir(path.dirname(catalogPath), { recursive: true })
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8")
  return catalogPath
}

async function ensureConfigText(configPath: string): Promise<string> {
  if (existsSync(configPath)) {
    const content = await readFile(configPath, "utf8")
    if (content.trim().length > 0) return content
  }
  await mkdir(path.dirname(configPath), { recursive: true })
  return `${JSON.stringify({ $schema: "https://opencode.ai/config.json" }, null, 2)}\n`
}

export async function setServerInJsonc(
  configPath: string,
  name: string,
  config: McpServerConfigDto,
): Promise<string> {
  const text = await ensureConfigText(configPath)
  const edits = modify(text, ["mcp", "servers", name], config, {
    formattingOptions: JSONC_FORMATTING,
  })
  const updated = applyEdits(text, edits)
  await writeFile(configPath, updated.endsWith("\n") ? updated : `${updated}\n`, "utf8")
  return configPath
}

export async function removeServerFromJsonc(
  configPath: string,
  name: string,
): Promise<string> {
  if (!existsSync(configPath)) return configPath
  const text = await readFile(configPath, "utf8")
  const edits = modify(text, ["mcp", "servers", name], undefined, {
    formattingOptions: JSONC_FORMATTING,
  })
  const updated = applyEdits(text, edits)
  await writeFile(configPath, updated.endsWith("\n") ? updated : `${updated}\n`, "utf8")
  return configPath
}

export function describeServerTarget(config: McpServerConfigDto | undefined): string {
  if (!config) return ""
  if (config.type === "remote") return config.url
  return config.command.join(" ")
}

function expandHome(value: string, home: string): string {
  if (value === "~") return home
  if (value.startsWith("~/")) return path.join(home, value.slice(2))
  return value.replaceAll("{home}", home)
}

/**
 * Resolves `~` and `{home}` in catalog commands and cwd against the machine running
 * this server, so one shared mcp-catalog.json works on every OpenCode host.
 */
export function resolvePortablePaths(config: McpServerConfigDto): McpServerConfigDto {
  if (config.type !== "local") return config
  const home = os.homedir()
  return {
    ...config,
    command: config.command.map((part) => expandHome(part, home)),
    ...(config.cwd ? { cwd: expandHome(config.cwd, home) } : {}),
  }
}

export function normalizeServerName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_")
}

export function sanitizeServerConfig(raw: Record<string, unknown>): McpServerConfigDto {
  if (raw.type === "remote") {
    if (typeof raw.url !== "string" || !raw.url.trim()) {
      throw new Error("Remote MCP server requires a non-empty url")
    }
    const out: McpServerConfigDto = {
      type: "remote",
      url: raw.url.trim(),
    }
    if (typeof raw.disabled === "boolean") out.disabled = raw.disabled
    if (typeof raw.codemode === "boolean") out.codemode = raw.codemode
    if (typeof raw.pool === "boolean") out.pool = raw.pool
    if (raw.protocol === "auto" || raw.protocol === "legacy" || raw.protocol === "2026-07-28") {
      out.protocol = raw.protocol
    }
    if (raw.oauth === false || (raw.oauth && typeof raw.oauth === "object")) {
      out.oauth = raw.oauth as false | Record<string, unknown>
    }
    if (raw.headers && typeof raw.headers === "object" && !Array.isArray(raw.headers)) {
      const headers: Record<string, string> = {}
      for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
        if (k.trim() && typeof v === "string") headers[k.trim()] = v
      }
      if (Object.keys(headers).length > 0) out.headers = headers
    }
    return out
  }

  if (raw.type === "local") {
    const command = Array.isArray(raw.command)
      ? raw.command.filter((part): part is string => typeof part === "string" && part.trim().length > 0)
      : []
    if (command.length === 0) {
      throw new Error("Local MCP server requires a non-empty command array")
    }
    const out: McpServerConfigDto = {
      type: "local",
      command,
    }
    if (typeof raw.cwd === "string" && raw.cwd.trim()) out.cwd = raw.cwd.trim()
    if (typeof raw.disabled === "boolean") out.disabled = raw.disabled
    if (typeof raw.codemode === "boolean") out.codemode = raw.codemode
    if (typeof raw.pool === "boolean") out.pool = raw.pool
    if (raw.protocol === "auto" || raw.protocol === "legacy" || raw.protocol === "2026-07-28") {
      out.protocol = raw.protocol
    }
    if (raw.environment && typeof raw.environment === "object" && !Array.isArray(raw.environment)) {
      const env: Record<string, string> = {}
      for (const [k, v] of Object.entries(raw.environment as Record<string, unknown>)) {
        if (k.trim() && typeof v === "string") env[k.trim()] = v
      }
      if (Object.keys(env).length > 0) out.environment = env
    }
    return out
  }

  throw new Error("MCP server config type must be 'remote' or 'local'")
}
