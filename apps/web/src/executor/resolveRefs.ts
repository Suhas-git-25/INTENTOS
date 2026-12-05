import { AppException, isRefValue } from '@webintentos/shared';

function getPathValue(root: unknown, pathParts: string[]): unknown {
  let curr: unknown = root;
  for (const part of pathParts) {
    if (curr === null || curr === undefined) {
      return undefined;
    }
    const idxMatch = part.match(/^([A-Za-z0-9_]+)\[(\d+)\]$/);
    if (idxMatch) {
      const prop = idxMatch[1]!;
      const idx = Number(idxMatch[2]);
      const obj = curr as Record<string, unknown>;
      const arr = obj[prop];
      if (!Array.isArray(arr)) return undefined;
      curr = arr[idx];
    } else {
      curr = (curr as Record<string, unknown>)[part];
    }
  }
  return curr;
}

export function resolveRefs(
  args: Record<string, unknown>,
  resultsByStepId: Record<string, unknown>,
): Record<string, unknown> {
  const resolveVal = (val: unknown): unknown => {
    if (isRefValue(val)) {
      const parts = val.$ref.split('.'); // ['steps', 's1', 'result', ...]
      const stepId = parts[1]!;
      if (!(stepId in resultsByStepId)) {
        throw new AppException(
          422,
          'VALIDATION_ERROR',
          `Cannot resolve $ref '${val.$ref}': step '${stepId}' has no result`,
        );
      }
      const fieldParts = parts.slice(3);
      const resolved = getPathValue(resultsByStepId[stepId], fieldParts);
      if (resolved === undefined) {
        throw new AppException(
          422,
          'VALIDATION_ERROR',
          `Cannot resolve $ref '${val.$ref}': path missing in step '${stepId}' output`,
        );
      }
      return resolved;
    }
    if (Array.isArray(val)) {
      return val.map(resolveVal);
    }
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = resolveVal(v);
      }
      return out;
    }
    return val;
  };

  return resolveVal(args) as Record<string, unknown>;
}
