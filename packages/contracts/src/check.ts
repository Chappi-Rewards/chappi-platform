// A small JSON Schema checker for the keywords this contract uses. Tests use it to prove that
// every mock response matches the contract.
export type Schema = {
  $ref?: string;
  oneOf?: Schema[];
  type?: string | string[];
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
};

type Root = { components: { schemas: Record<string, Schema> } };

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number')
    return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

export function problems(
  value: unknown,
  schema: Schema,
  root: Root,
  path = '$',
): string[] {
  if (schema.$ref) {
    const name = schema.$ref.replace('#/components/schemas/', '');
    const target = root.components.schemas[name];
    if (!target) return [`${path}: unknown schema ${schema.$ref}`];
    return problems(value, target, root, path);
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter(
      (option) => problems(value, option, root, path).length === 0,
    );
    return passing.length === 1
      ? []
      : [
          `${path}: matches ${passing.length} of the oneOf options, not exactly 1`,
        ];
  }
  const found: string[] = [];
  const actual = typeOf(value);
  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok =
      allowed.includes(actual) ||
      (actual === 'integer' && allowed.includes('number'));
    if (!ok)
      return [`${path}: expected ${allowed.join(' or ')}, got ${actual}`];
  }
  if (schema.enum && !schema.enum.includes(value))
    found.push(`${path}: ${String(value)} is not allowed`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      found.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum)
      found.push(`${path}: above ${schema.maximum}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      found.push(`${path}: too short`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      found.push(`${path}: too long`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      found.push(`${path}: does not match ${schema.pattern}`);
  }
  if (actual === 'array' && schema.items) {
    (value as unknown[]).forEach((item, i) =>
      found.push(...problems(item, schema.items!, root, `${path}[${i}]`)),
    );
  }
  if (actual === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (!(key in record)) found.push(`${path}.${key}: missing`);
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (key in record)
        found.push(...problems(record[key], child, root, `${path}.${key}`));
    }
    if (schema.properties) {
      for (const key of Object.keys(record))
        if (!(key in schema.properties))
          found.push(`${path}.${key}: not in contract`);
    }
  }
  return found;
}
