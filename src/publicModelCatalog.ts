// Match the complete service root so that a proxy or tenant-specific URL never inherits another catalog.
const catalogProviders = new Map<string, string>([
  ['https://api.openai.com/v1', 'openai'],
  ['https://api.deepseek.com', 'deepseek'],
  ['https://api.deepseek.com/v1', 'deepseek'],
  ['https://openrouter.ai/api/v1', 'openrouter'],
  ['https://api.mistral.ai/v1', 'mistral'],
  ['https://api.groq.com/openai/v1', 'groq'],
  ['https://api.x.ai/v1', 'xai'],
  ['https://api.moonshot.ai/v1', 'moonshotai'],
  ['https://api.moonshot.cn/v1', 'moonshotai-cn'],
  ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'alibaba-cn'],
  ['https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'alibaba'],
  ['https://api.siliconflow.cn/v1', 'siliconflow-cn'],
  ['https://api.siliconflow.com/v1', 'siliconflow'],
]);

export function getCatalogProviderId(providerRoot: string): string | null {
  return catalogProviders.get(providerRoot) ?? null;
}

export function normalizeModelIds(values: unknown[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value)) continue;
    const id = value.trim();
    const key = id.toLowerCase();
    if (!id || id.length > 200 || seen.has(key)) continue;
    ids.push(id);
    seen.add(key);
  }
  return ids;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function modelIdsFromPublicCatalog(payload: unknown, providerId: string): string[] {
  if (!record(payload) || !record(payload.providers)) return [];
  if (!Object.prototype.hasOwnProperty.call(payload.providers, providerId)) return [];
  const provider = payload.providers[providerId];
  if (!record(provider) || !record(provider.models)) return [];
  const ids = Object.entries(provider.models).map(([key, model]) =>
    record(model) && typeof model.id === 'string' && model.id.trim() ? model.id : key,
  );
  return normalizeModelIds(ids);
}
