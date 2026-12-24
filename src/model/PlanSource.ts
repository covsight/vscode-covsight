import yaml from 'js-yaml';

/**
 * Reads testplan text the way covsight does.
 *
 * covsight reads YAML with PyYAML, which follows YAML 1.1; js-yaml follows 1.2. The two disagree on
 * unquoted words such as `on`, `010` and `1.0`, and these end up in test names through `{key}`
 * substitutions, where a different name would give a different verdict.
 */
export function readPlanSource(source: string): unknown {
  try {
    // `json`: a repeated key takes the last value, as in PyYAML and Python's json.
    return yaml.load(source, { schema: SCHEMA, json: true });
  } catch (err) {
    // Some JSON is not YAML, for example when it is indented with tabs.
    try {
      return JSON.parse(source) as unknown;
    } catch {
      throw err;
    }
  }
}

/** What Python's `str` gives for a value read by {@link readPlanSource}. */
export function planText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value === null || value === undefined) {
    return 'None';
  }
  if (typeof value === 'boolean') {
    return value ? 'True' : 'False';
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

const BOOL = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;
const INT = /^[-+]?(?:0b[01_]+|0x[0-9a-fA-F_]+|0[0-7_]*|[1-9][0-9_]*(?::[0-5]?[0-9])*)$/;
const FLOAT = /^(?:[-+]?[0-9][0-9_]*\.[0-9_]*(?:[eE][-+][0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?)$/;
const DATE = /^\d{4}-\d\d-\d\d$/;

function scalar(tag: string, pattern: RegExp, construct: (text: string) => unknown): yaml.Type {
  return new yaml.Type(`tag:yaml.org,2002:${tag}`, {
    kind: 'scalar',
    resolve: (data: unknown) => typeof data === 'string' && pattern.test(data),
    construct,
  });
}

function toInt(text: string): number | string {
  const negative = text.startsWith('-');
  const digits = text.replace(/^[-+]/, '').replaceAll('_', '');
  let value: bigint;
  if (digits.includes(':')) {
    value = digits.split(':').reduce((sum, part) => sum * 60n + BigInt(part), 0n);
  } else if (/^0[0-7]+$/.test(digits)) {
    value = BigInt(`0o${digits.slice(1)}`);
  } else {
    value = BigInt(digits);
  }
  value = negative ? -value : value;
  // A number that would lose digits stays text; nothing computes with it.
  return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
}

/** A fraction stays text, so that `1.0` does not turn into `1`. */
function floatText(text: string): string {
  const value = Number(text.replaceAll('_', ''));
  return Number.isInteger(value) && Math.abs(value) < 1e16 ? value.toFixed(1) : String(value);
}

// These replace the types of js-yaml that have the same tags.
const SCHEMA = yaml.DEFAULT_SCHEMA.extend({
  implicit: [
    scalar('bool', BOOL, (text) => /^(?:yes|true|on)$/i.test(text)),
    scalar('int', INT, toInt),
    scalar('float', FLOAT, floatText),
    scalar('timestamp', DATE, (text) => text),
  ],
});
