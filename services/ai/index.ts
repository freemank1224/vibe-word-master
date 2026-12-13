
import type { AIService, SpellingResult } from "./types";
import type { WordEntry, InputSession } from "../../types";
import { AISettings, type AITask } from "./settings";
import { isSupabaseConfigured, supabase } from "../../lib/supabaseClient";
import { getImageGenerationEdgeDebugInfo, requestImageGenerationViaEdge } from '../imageGenerationEdge';
import { createLazyResource } from '../../utils/lazyResource';
import { withinDeadline } from '../dictionaryLookupCache';
import { createEdgeSpellingCheck } from './spellingEdge';

const readRuntimeEnv = (key: string): string | undefined => {
  const viteEnv = (import.meta as any)?.env;
  const viteVal = viteEnv?.[key];
  if (typeof viteVal === 'string' && viteVal.length > 0) return viteVal;

  const processEnv = typeof globalThis !== 'undefined' ? (globalThis as any)?.process?.env : undefined;
  const processVal = processEnv?.[key];
  if (typeof processVal === 'string' && processVal.length > 0) return processVal;

  return undefined;
};

class AIServiceManager implements AIService {
  private loadGemini = createLazyResource(() => import('./geminiProvider').then(({ GeminiProvider }) => new GeminiProvider()));
  private loadOpenAI = createLazyResource(() => import('./openaiProvider').then(({ OpenAIProvider }) => new OpenAIProvider()));
  private loadLocal = createLazyResource(() => import('./spellingClient').then(({ SpellingClient }) => new SpellingClient()));
  private prepareSpelling = createLazyResource(async () => {
    const local = await this.loadLocal();
    if (!await local.preload()) throw new Error('Local dictionary unavailable');
  });
  private checkEdge = createEdgeSpellingCheck(async (word, signal) => {
    const { data, error } = await supabase.functions.invoke<SpellingResult>('spelling-check', {
      body: { word }, signal,
    });
    return error ? null : data;
  }, this.getValidationTimeoutMs(2500));
  private missingSpellingApiKeyWarned = false;
  private spellingEdgeUnavailableWarned = false;

  // Track AI availability for graceful degradation
  private enabled: boolean = false;
  private available: boolean = false;

  constructor() {
    this.checkAvailability();
  }

  private getValidationTimeoutMs(defaultMs = 2000): number {
    const raw = readRuntimeEnv('VITE_SPELLING_TIMEOUT_MS') || readRuntimeEnv('SPELLING_TIMEOUT_MS') || defaultMs;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return defaultMs;
    return Math.max(500, Math.min(5000, parsed));
  }

  private getPreferredTextEndpoint(defaultEndpoint?: string): string | undefined {
    return (
      readRuntimeEnv('VITE_TEXT_ENDPOINT_CN')
      || readRuntimeEnv('TEXT_ENDPOINT_CN')
      || defaultEndpoint
    );
  }

  private resolveProviderApiKey(providerType: string): string | undefined {
    const lowered = (providerType || 'gemini').toLowerCase();
    if (lowered === 'openai' || lowered === 'custom') {
      return readRuntimeEnv('OPENAI_API_KEY') || readRuntimeEnv('VITE_OPENAI_API_KEY');
    }
    return readRuntimeEnv('GEMINI_API_KEY') || readRuntimeEnv('VITE_GEMINI_API_KEY');
  }

  private async checkAvailability() {
    // Check if AI service has valid configuration
    const config = this.resolveConfig('TEXT');
    this.enabled = !!config.apiKey;
    this.available = this.enabled;
  }

  private getProvider(type: string): Promise<AIService> {
    const providerType = (type || 'gemini').toLowerCase();
    
    if (providerType === 'openai' || providerType === 'custom') {
      return this.loadOpenAI(); // Custom usually implies OpenAI-compatible API
    }
    
    return this.loadGemini();
  }

  private resolveConfig(task: AITask) {
    // 1. Try Task-Specific User Settings (BYOK)
    const userProvider = AISettings.getTaskProvider(task);
    const userConfig = AISettings.getConfig(userProvider, task);

    if (userConfig.apiKey) {
      return {
        providerType: userProvider,
        apiKey: userConfig.apiKey,
        endpoint: userConfig.endpoint,
        modelName: userConfig.modelName
      };
    }

    // 2. Fallback to Global User Settings (Legacy/Default)
    const globalProvider = AISettings.getProvider();
    const globalConfig = AISettings.getConfig(globalProvider);
    if (globalConfig.apiKey) {
      return {
        providerType: globalProvider,
        apiKey: globalConfig.apiKey,
        endpoint: globalConfig.endpoint,
        modelName: globalConfig.modelName
      };
    }

    // 3. Fallback to Environment Variables
    const envProvider =
      readRuntimeEnv(`${task}_PROVIDER`)
      || readRuntimeEnv(`VITE_${task}_PROVIDER`)
      || (task === 'IMAGE_GEN' ? 'openai' : 'gemini');
    const providerFallbackKey = this.resolveProviderApiKey(envProvider);
    const envKey =
      readRuntimeEnv(`${task}_API_KEY`)
      || readRuntimeEnv(`VITE_${task}_API_KEY`)
      || providerFallbackKey;
    const envEndpoint =
      readRuntimeEnv(`${task}_ENDPOINT`)
      || readRuntimeEnv(`VITE_${task}_ENDPOINT`)
      || (envProvider === 'openai'
        ? (readRuntimeEnv('OPENAI_ENDPOINT') || readRuntimeEnv('VITE_OPENAI_ENDPOINT'))
        : (readRuntimeEnv('GEMINI_ENDPOINT') || readRuntimeEnv('VITE_GEMINI_ENDPOINT')));

    const resolved = {
      providerType: envProvider,
      apiKey: envKey,
      endpoint: envEndpoint,
      modelName: undefined
    };

    if (task === 'TEXT') {
      resolved.endpoint = this.getPreferredTextEndpoint(resolved.endpoint);
    }

    return resolved;
  }

  async generateImageHint(word: string, promptOverride?: string): Promise<string | null> {
    try {
      const result = await requestImageGenerationViaEdge({
        word,
        language: 'en',
        promptOverride,
      });
      return result.dataUrl;
    } catch (error) {
      console.error('Image generation via edge failed:', error);
      return null;
    }
  }

  getImageGenerationDebugInfo() {
    return {
      ...getImageGenerationEdgeDebugInfo(),
      resolvedProviderType: 'supabase-edge-function',
      resolvedEndpoint: 'image-generate',
      resolvedHasApiKey: isSupabaseConfigured,
      timestamp: new Date().toISOString(),
    };
  }

  async generateSpeech(text: string): Promise<AudioBuffer | string | null> {
    const { providerType, apiKey, endpoint } = this.resolveConfig('TEXT');
    const provider = await this.getProvider(providerType);
    return provider.generateSpeech(text, apiKey, endpoint);
  }

  async extractWordFromImage(base64Image: string): Promise<string | null> {
    const { providerType, apiKey, endpoint } = this.resolveConfig('VISION');
    const provider = await this.getProvider(providerType);
    return provider.extractWordFromImage(base64Image, apiKey, endpoint);
  }

  // Start only on the word entry screen. Validation remains responsible
  // for retrying a failed warm-up and for choosing the remote fallback.
  preloadSpelling() {
    return this.prepareSpelling().catch(() => {});
  }

  async validateImportWords(words: string[]) {
    const local = await this.loadLocal();
    return local.validateImportWords(words);
  }

  async validateSpelling(word: string, apiKey?: string, endpoint?: string, options?: { skipLLM?: boolean; signal?: AbortSignal }): Promise<SpellingResult> {
    const localResult = await this.loadLocal().then(local => local.validateSpelling(word)).catch(() => null);
    if (localResult?.found) {
      return { isValid: localResult.isValid, suggestion: localResult.suggestion || undefined };
    }
    if (options?.skipLLM) return { isValid: false, found: false };

    if (isSupabaseConfigured) {
      const result = await this.checkEdge(word, options?.signal);
      if (result) return result;
      if (options?.signal?.aborted) return { isValid: false, serviceError: true };
      if (!this.spellingEdgeUnavailableWarned) {
        console.warn('Spelling check unavailable, using permissive fallback.');
        this.spellingEdgeUnavailableWarned = true;
      }
      return { isValid: true };
    }

    // 2. Fallback to remote spelling check
    // If explicit args provided (e.g. from testing UI), use them
    if (apiKey) {
       console.log(`Local validation miss for: "${word}", falling back to remote spelling check...`);
       const userProvider = AISettings.getProvider();
       const provider = await this.getProvider(userProvider);
       return withinDeadline(
         signal => provider.validateSpelling(word, apiKey, endpoint, { signal }),
         this.getValidationTimeoutMs(), options?.signal,
       ).catch(() => ({ isValid: false, serviceError: true }));
    }

    const { providerType, apiKey: resolvedKey, endpoint: resolvedEndpoint } = this.resolveConfig('TEXT');
    const spellingProviderType =
      readRuntimeEnv('SPELLING_CHECK_PROVIDER')
      || readRuntimeEnv('VITE_SPELLING_CHECK_PROVIDER')
      || providerType;

    const spellingApiKey =
      readRuntimeEnv('SPELLING_CHECK_API_KEY')
      || readRuntimeEnv('VITE_SPELLING_CHECK_API_KEY')
      || resolvedKey;

    const spellingEndpoint =
      readRuntimeEnv('SPELLING_CHECK_ENDPOINT')
      || readRuntimeEnv('VITE_SPELLING_CHECK_ENDPOINT')
      || resolvedEndpoint;

    if (!spellingApiKey) {
      if (!this.missingSpellingApiKeyWarned) {
        console.warn('No spelling API key configured (SPELLING_CHECK_API_KEY / GEMINI_API_KEY). Remote spelling check is disabled, using permissive fallback.');
        this.missingSpellingApiKeyWarned = true;
      }
      return { isValid: true };
    }

    console.log(`Local validation miss for: "${word}", falling back to remote spelling check...`);

    const timeoutMs = this.getValidationTimeoutMs();
    try {
      const spellingProvider = await this.getProvider(spellingProviderType);
      return await withinDeadline(
        signal => spellingProvider.validateSpelling(word, spellingApiKey, spellingEndpoint, { signal }),
        timeoutMs, options?.signal,
      );
    } catch (error) {
      console.warn(`Remote spelling check failed, fallback to permissive mode for "${word}":`, error);
      return { isValid: true };
    }
  }

  async optimizeWordSelection(
      words: WordEntry[],
      sessions: InputSession[],
      targetCount: number
  ): Promise<string[] | null> {
    const { providerType, apiKey, endpoint } = this.resolveConfig('TEXT');
    const provider = await this.getProvider(providerType);

    if (!provider.optimizeWordSelection) return null;

    return provider.optimizeWordSelection(words, sessions, targetCount, apiKey, endpoint);
  }

  /**
   * Validates a phrase (2-3 words).
   * Returns validation result with highlighting and collocation check flag.
   */
  async validatePhrase(phrase: string): Promise<SpellingResult> {
    const result = await this.loadLocal().then(local => local.validatePhrase(phrase)).catch(() => null);
    if (!result || result.error === 'DICT_NOT_LOADED') return { isValid: false, serviceError: true };
    return result;
  }

  /**
   * Validates if a 2-word phrase is a common collocation.
   * Returns { isCommon: boolean } with a configurable deadline and graceful degradation.
   */
  async validateCollocation(phrase: string): Promise<{ isCommon: boolean }> {
    // Re-check availability in case it changed
    await this.checkAvailability();

    if (!this.enabled || !this.available) {
      console.log('AI unavailable, assuming phrase is valid');
      return { isCommon: true }; // Degradation: assume valid
    }

    try {
      // Timeout protection (default 2s, configurable)
      const timeoutMs = this.getValidationTimeoutMs();
      return await withinDeadline(signal => this.performCollocationCheck(phrase, signal), timeoutMs);
    } catch (error) {
      console.error('Collocation check failed:', error);
      return { isCommon: true }; // Conservative degradation
    }
  }

  private async performCollocationCheck(phrase: string, signal: AbortSignal): Promise<{ isCommon: boolean }> {
    const { providerType, apiKey, endpoint } = this.resolveConfig('TEXT');
    const provider = await this.getProvider(providerType);

    if (provider.validateCollocation) {
      return await provider.validateCollocation(phrase, apiKey, endpoint, signal);
    }
    // Fallback: assume common
    return { isCommon: true };
  }
}


export const aiService = new AIServiceManager();
export * from "./types";
