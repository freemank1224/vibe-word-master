import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import { processAndUploadImage } from './imageProcessAndUpload';
import { decodeImageGenerationError } from './imageGenerationFeedback';

export type ImageGenerationProviderId = 'openai' | 'letsmakesail' | 'newapi' | 'tokendance' | 'edge' | 'cache';

export type ImageGenerationEdgeRequest = {
  word: string;
  language?: string;
  promptOverride?: string;
  partOfSpeech?: string; // 'noun' | 'verb' | 'adjective' | 'adverb' | 'other' — steers depiction strategy
  force?: boolean; // Force regeneration, skip cache
  requestId?: string;
  expectedUserId?: string;
};

export type ImageGenerationEdgeResult = {
  dataUrl: string | null; // null for cache hits
  providerId: ImageGenerationProviderId;
  model?: string | null;
  // New fields for shared image storage
  publicUrl?: string | null;
  assetId?: string | null;
  source?: 'cache-hit' | 'generated';
  persistMode?: 'client' | 'server';
};

export const requestImageGenerationViaEdge = async (
  request: ImageGenerationEdgeRequest,
): Promise<ImageGenerationEdgeResult> => {
  const word = (request.word || '').trim();
  if (!word) {
    throw new Error('Word is empty');
  }

  if (!isSupabaseConfigured) {
    throw new Error('Supabase is not configured for image generation');
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session || (request.expectedUserId && session.user.id !== request.expectedUserId)) {
    throw new Error('Image generation session changed');
  }
  // The Edge Function bounds each provider attempt. A shorter client timer
  // would discard a successful fallback image after its quota was consumed.
  const { data, error } = await supabase.functions.invoke('image-generate', {
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: {
      word,
      requestId: request.requestId || crypto.randomUUID(),
      language: request.language || 'en',
      prompt: request.promptOverride,
      partOfSpeech: request.partOfSpeech,
      force: request.force || false,
      clientPersist: true,
    },
  });

  if (error) {
    throw await decodeImageGenerationError(error);
  }

  const providerId = typeof data?.providerId === 'string' && data.providerId.length > 0
    ? data.providerId as ImageGenerationProviderId
    : 'edge';

  // Cache hit: dataUrl is null but publicUrl is set
  if (data?.source === 'cache-hit' && data?.publicUrl) {
    return {
      dataUrl: null,
      providerId: providerId,
      model: data.model || 'cached',
      publicUrl: data.publicUrl,
      assetId: data.assetId || null,
      source: 'cache-hit',
    };
  }

  // Generated: dataUrl is present (backward compatible)
  if (typeof data?.dataUrl !== 'string' || data.dataUrl.length === 0) {
    throw new Error('image-generate returned empty dataUrl');
  }

  // Client-managed persistence: convert to WebP in-browser and upload.
  // This is the reliable path (edge-function WebP encoding is unreliable).
  if (data?.persistMode === 'client') {
    try {
      const { data: current } = await supabase.auth.getSession();
      if (current.session?.user.id !== session.user.id) throw new Error('Image generation session changed');
      const uploaded = await processAndUploadImage({
        dataUrl: data.dataUrl,
        displayWord: word,
        language: request.language || 'en',
        model: typeof data?.model === 'string' ? data.model : null,
      });
      return {
        dataUrl: data.dataUrl,
        providerId,
        model: typeof data?.model === 'string' ? data.model : null,
        publicUrl: uploaded.publicUrl,
        assetId: uploaded.assetId,
        source: 'generated',
        persistMode: 'client',
      };
    } catch (e) {
      // Fallback: keep dataUrl for display, no publicUrl persisted yet.
      console.warn('[imageGenerationEdge] client persist failed:', e);
      return {
        dataUrl: data.dataUrl,
        providerId,
        model: typeof data?.model === 'string' ? data.model : null,
        publicUrl: null,
        assetId: null,
        source: 'generated',
        persistMode: 'client',
      };
    }
  }

  // Legacy server-managed persistence.
  return {
    dataUrl: data.dataUrl,
    providerId,
    model: typeof data?.model === 'string' ? data.model : null,
    publicUrl: data.publicUrl || null,
    assetId: data.assetId || null,
    source: 'generated',
    persistMode: 'server',
  };
};

export const getImageGenerationEdgeDebugInfo = () => ({
  mode: 'supabase-edge-function',
  functionName: 'image-generate',
  supabaseConfigured: isSupabaseConfigured,
  timestamp: new Date().toISOString(),
});
