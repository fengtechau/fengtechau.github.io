import { describe, expect, it } from 'vitest';

import {
  RECENT_TOOLS_LIMIT,
  RECENT_TOOLS_STORAGE_KEY,
  addRecentTool,
  clearRecentTools,
  parseRecentTools,
  readRecentToolIds,
  readRecentTools,
  recordRecentTool,
} from './recent-tools';
import type { ToolId } from './tool-registry';

function memoryStorage(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: (key: string) => (key === RECENT_TOOLS_STORAGE_KEY ? value : null),
    setItem: (key: string, next: string) => {
      if (key === RECENT_TOOLS_STORAGE_KEY) {
        value = next;
      }
    },
    removeItem: (key: string) => {
      if (key === RECENT_TOOLS_STORAGE_KEY) {
        value = null;
      }
    },
  };
}

describe('recent tools helpers', () => {
  it('puts the newest tool first and removes the previous visit', () => {
    expect(addRecentTool(['gst', 'subnet'], 'gst')).toEqual(['gst', 'subnet']);
  });

  it('keeps the list bounded', () => {
    const ids: ToolId[] = ['gst', 'subnet', 'diff', 'redact'];
    expect(addRecentTool(ids, 'timezone')).toEqual([
      'timezone',
      'gst',
      'subnet',
      'diff',
    ]);
    expect(addRecentTool(ids, 'timezone')).toHaveLength(RECENT_TOOLS_LIMIT);
    expect(addRecentTool(ids, 'timezone', 0)).toEqual([]);
  });

  it('drops unknown, duplicate and non-string entries from storage', () => {
    expect(
      parseRecentTools(
        JSON.stringify([
          'gst',
          'not-a-tool',
          42,
          'gst',
          'subnet',
          'diff',
          'redact',
          'timezone',
        ]),
      ),
    ).toEqual(['gst', 'subnet', 'diff', 'redact']);
  });

  it('survives malformed or non-array storage values', () => {
    expect(parseRecentTools(null)).toEqual([]);
    expect(parseRecentTools('not json')).toEqual([]);
    expect(parseRecentTools(JSON.stringify({ recent: ['gst'] }))).toEqual([]);
    expect(parseRecentTools(JSON.stringify(['gst']), 0)).toEqual([]);
  });

  it('reads resolved tool definitions and skips ids with no registry entry', () => {
    const storage = memoryStorage(JSON.stringify(['gst', 'gone']));
    expect(readRecentToolIds(storage)).toEqual(['gst']);
    expect(readRecentTools(storage).map((tool) => tool.id)).toEqual(['gst']);
  });

  it('returns an empty list when storage throws or is unavailable', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readRecentToolIds(broken)).toEqual([]);
    expect(readRecentToolIds(null)).toEqual([]);
  });

  it('records a visit and replaces an existing entry in place', () => {
    const storage = memoryStorage();
    recordRecentTool('gst', storage);
    recordRecentTool('subnet', storage);
    recordRecentTool('gst', storage);
    expect(readRecentToolIds(storage)).toEqual(['gst', 'subnet']);
  });

  it('ignores storage write failures', () => {
    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    expect(() => recordRecentTool('gst', failing)).not.toThrow();
  });

  it('clears the remembered list', () => {
    const storage = memoryStorage(JSON.stringify(['gst']));
    clearRecentTools(storage);
    expect(readRecentToolIds(storage)).toEqual([]);
  });
});
