import { resolveProviderId, supportsMediumImageQuality, type ProviderConfig } from './provider.ts';

export { buildPrompt } from './prompt.ts';

export type { ProviderConfig } from './provider.ts';

export const getProviderConfigs = (): ProviderConfig[] => {
  const primaryBaseUrl = Deno.env.get('PRIMARY_IMAGE_GEN_BASE_URL')
    || Deno.env.get('IMAGE_GEN_ENDPOINT')
    || '';
  const primaryApiKey = Deno.env.get('PRIMARY_IMAGE_GEN_API_KEY')
    || Deno.env.get('IMAGE_GEN_API_KEY')
    || '';
  const primaryModel = Deno.env.get('PRIMARY_IMAGE_GEN_MODEL')
    || Deno.env.get('IMAGE_GEN_MODEL')
    || 'codex-gpt-image-2';

  const secondaryBaseUrl = Deno.env.get('SECONDARY_IMAGE_GEN_BASE_URL') || '';
  const secondaryApiKey = Deno.env.get('SECONDARY_IMAGE_GEN_API_KEY') || '';
  const secondaryModel = Deno.env.get('SECONDARY_IMAGE_GEN_MODEL') || 'codex-gpt-image-2';

  const backupBaseUrl = Deno.env.get('BACKUP_IMAGE_GEN_BASE_URL')
    || 'https://tokendance.space/gateway/v1/images/generations';
  const backupApiKey = Deno.env.get('BACKUP_IMAGE_GEN_API_KEY') || '';
  const backupModel = Deno.env.get('BACKUP_IMAGE_GEN_MODEL') || 'ernie-image';

  const providers: ProviderConfig[] = [];

  if (primaryBaseUrl && primaryApiKey) {
    providers.push({
      id: resolveProviderId(primaryBaseUrl, 'letsmakesail'),
      baseUrl: primaryBaseUrl,
      apiKey: primaryApiKey,
      model: primaryModel,
    });
  }

  if (secondaryBaseUrl && secondaryApiKey) {
    providers.push({
      id: resolveProviderId(secondaryBaseUrl, 'newapi'),
      baseUrl: secondaryBaseUrl,
      apiKey: secondaryApiKey,
      model: secondaryModel,
    });
  }

  if (backupBaseUrl && backupApiKey) {
    providers.push({
      id: resolveProviderId(backupBaseUrl, 'tokendance'),
      baseUrl: backupBaseUrl,
      apiKey: backupApiKey,
      model: backupModel,
    });
  }

  return providers.filter(provider => supportsMediumImageQuality(provider.model));
};
