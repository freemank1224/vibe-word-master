import { isSupabaseConfigured, supabase } from '../lib/supabaseClient.ts';
import { processAndUploadImage } from './imageProcessAndUpload.ts';
import { decodeImageGenerationError, ImageGenerationError } from './imageGenerationFeedback.ts';

export type ImageGenerationProviderId = 'openai' | 'letsmakesail' | 'newapi' | 'tokendance' | 'edge' | 'cache';

export type ImageGenerationEdgeRequest = {
  word: string;
  language?: string;
  promptOverride?: string;
  partOfSpeech?: string; // 'noun' | 'verb' | 'adjective' | 'adverb' | 'other' — steers depiction strategy
  force?: boolean; // Force regeneration, skip cache
  requestId?: string;
  expectedUserId?: string;
  preferServerPersist?: boolean;
};

export type ImageGenerationEdgeResult = {
  dataUrl: string | null; // null for cache hits and server-stored library images
  providerId: ImageGenerationProviderId;
  model?: string | null;
  // New fields for shared image storage
  publicUrl?: string | null;
  assetId?: string | null;
  source?: 'cache-hit' | 'generated';
  persistMode?: 'client' | 'server';
};

// The edge allows 90 seconds for providers. Leave time for the cache,
// inspection, upload and quota settlement. Race non-abortable operations
// (e.g. a stalled session lookup) as well as signalling the HTTP request.
export async function withImageDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>, timeoutMs = 120_000,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new ImageGenerationError('IMAGE_GENERATION_TIMEOUT');
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

export const requestImageGenerationViaEdge = (
  request: ImageGenerationEdgeRequest,
  signal?: AbortSignal,
): Promise<ImageGenerationEdgeResult> => signal
  ? invokeGeneration(request, signal)
  : withImageDeadline(deadline => invokeGeneration(request, deadline));

async function invokeGeneration(
  request: ImageGenerationEdgeRequest, signal: AbortSignal,
): Promise<ImageGenerationEdgeResult> {
  const word = (request.word || '').trim();
  if (!word) {
    throw new Error('Word is empty');
  }

  if (!isSupabaseConfigured) {
    throw new Error('Supabase is not configured for image generation');
  }

  const { data: { session } } = await supabase.auth.getSession();
  signal.throwIfAborted();
  if (!session || (request.expectedUserId && session.user.id !== request.expectedUserId)) {
    throw new Error('Image generation session changed');
  }
  const { data, error } = await supabase.functions.invoke('image-generate', {
    signal,
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: {
      word,
      requestId: request.requestId || crypto.randomUUID(),
      language: request.language || 'en',
      prompt: request.promptOverride,
      partOfSpeech: request.partOfSpeech,
      force: request.force || false,
      // Older functions ignore the opt-in and still return client-persistable bytes.
      clientPersist: true,
      ...(request.preferServerPersist ? { preferServerPersist: true } : {}),
    },
  });

  signal.throwIfAborted();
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

  if (request.preferServerPersist && data?.source === 'generated' &&
      data.persistMode === 'server' && data.publicUrl && data.assetId) {
    return {
      dataUrl: null, publicUrl: data.publicUrl, assetId: data.assetId,
      providerId, model: data.model ?? null, source: 'generated', persistMode: 'server',
    };
  }

  // Direct consumers use the bytes. Old deployments and failed server uploads
  // also supply them so the browser can still persist or display the image.
  if (typeof data?.dataUrl !== 'string' || data.dataUrl.length === 0) {
    throw new Error('image-generate returned empty dataUrl');
  }

  // Client-managed persistence: convert to WebP in-browser and upload.
  if (data?.persistMode === 'client') {
    try {
      const { data: current } = await supabase.auth.getSession();
      signal.throwIfAborted();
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
      signal.throwIfAborted();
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
}

export const getImageGenerationEdgeDebugInfo = () => ({
  mode: 'supabase-edge-function',
  functionName: 'image-generate',
  supabaseConfigured: isSupabaseConfigured,
  timestamp: new Date().toISOString(),
});
