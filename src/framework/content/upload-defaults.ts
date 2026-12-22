import { config } from 'src/ui-config';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The values a deployment names for the upload fields of a plugin, from the
// key UPLOAD_DEFAULTS of its configuration: an object of plugins, each an
// object of field name to text, for example
// `{ "deb": { "distribution": "bookworm" } }`. A field the deployment names
// starts at its value; every other field starts at its own fallback.
//
// A key or value that is not what that shape says is left out, so a mistaken
// configuration never breaks the dialog: the plugin's fallbacks apply.
export function uploadDefaults(plugin: string): Record<string, string> {
  const all = (config as { UPLOAD_DEFAULTS?: unknown } | null)?.UPLOAD_DEFAULTS;
  if (!isRecord(all) || !Object.prototype.hasOwnProperty.call(all, plugin)) {
    return {};
  }

  const named = all[plugin];
  if (!isRecord(named)) {
    return {};
  }

  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(named)) {
    if (typeof value === 'string' && value !== '') {
      values[name] = value;
    }
  }

  return values;
}
