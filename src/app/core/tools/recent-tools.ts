import { TOOLS, ToolId, ToolDefinition, findTool } from './tool-registry';

/** Where the visitor's recent tools are remembered, on this browser only. */
export const RECENT_TOOLS_STORAGE_KEY = 'fengtech.recentTools';

/** How many recent tools the hub offers to pick up again. */
export const RECENT_TOOLS_LIMIT = 4;

const TOOL_IDS = new Set<string>(TOOLS.map((tool) => tool.id));

/**
 * Adds a tool to the front of the recent list.
 *
 * Pure so the ordering and de-duplication can be unit tested without a
 * browser. Unknown ids are ignored when reading from storage.
 */
export function addRecentTool(
  ids: readonly ToolId[],
  id: ToolId,
  limit = RECENT_TOOLS_LIMIT,
): readonly ToolId[] {
  return [id, ...ids.filter((item) => item !== id)].slice(0, Math.max(0, limit));
}

/** Turns whatever was stored into a clean, recognised list of tool ids. */
export function parseRecentTools(
  raw: string | null,
  limit = RECENT_TOOLS_LIMIT,
): ToolId[] {
  if (!raw || limit <= 0) {
    return [];
  }

  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) {
      return [];
    }

    const result: ToolId[] = [];
    for (const item of value) {
      if (
        typeof item !== 'string' ||
        !TOOL_IDS.has(item) ||
        result.includes(item as ToolId)
      ) {
        continue;
      }
      result.push(item as ToolId);
      if (result.length === limit) {
        break;
      }
    }
    return result;
  } catch {
    return [];
  }
}

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Storage can be blocked in private mode or by a strict policy.
    return null;
  }
}

export function readRecentToolIds(
  storage: StorageReader | null = browserStorage(),
): ToolId[] {
  if (!storage) {
    return [];
  }
  try {
    return parseRecentTools(storage.getItem(RECENT_TOOLS_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Resolves stored ids to registry entries, skipping anything unrecognised. */
export function readRecentTools(
  storage: StorageReader | null = browserStorage(),
): ToolDefinition[] {
  return readRecentToolIds(storage).map((id) => findTool(id));
}

/** Records a visit to a tool. Failures are harmless: recents are a convenience. */
export function recordRecentTool(
  id: ToolId,
  storage: StorageWriter | null = browserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    const next = addRecentTool(readRecentToolIds(storage), id);
    storage.setItem(RECENT_TOOLS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private mode or a full quota — the tool still works without this hint.
  }
}

export function clearRecentTools(
  storage: Pick<Storage, 'removeItem'> | null = browserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(RECENT_TOOLS_STORAGE_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
