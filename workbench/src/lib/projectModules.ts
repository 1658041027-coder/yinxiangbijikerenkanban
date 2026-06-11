export function pickDefaultModuleId(modules: Array<{ id: string; name: string }>) {
  const exp = modules.find((m) => m.name === '试验台账');
  const prob = modules.find((m) => m.name === '隐患台账');
  return exp?.id || prob?.id || modules[0]?.id || null;
}

export function resolveActiveModuleId(
  modules: Array<{ id: string; name: string }>,
  options?: { preferModuleId?: string | null; keepModuleId?: string | null },
) {
  let nextModuleId = pickDefaultModuleId(modules);
  if (options?.preferModuleId && modules.some((m) => m.id === options.preferModuleId)) {
    nextModuleId = options.preferModuleId;
  } else if (options?.keepModuleId && modules.some((m) => m.id === options.keepModuleId)) {
    nextModuleId = options.keepModuleId;
  }
  return nextModuleId;
}
