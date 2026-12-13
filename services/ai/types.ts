import { WordEntry, InputSession } from "../../types";

export interface WordAnalysisData {
  id: string;
  text: string;
  error_count: number;
  score?: number;
  last_tested: number | null;
  created_at?: number;
}

export interface SpellingResult {
  isValid: boolean;
  suggestion?: string;
  found?: boolean; // Used by local provider
  serviceError?: boolean; // Indicates service was unreachable

  // Phrase validation fields
  needsCollocationCheck?: boolean; // 2-word phrases need AI collocation check
  highlightedPhrase?: string; // Display phrase with errors highlighted: "go [cyclling]"
  isCommon?: boolean; // AI collocation check result: true = common, false = uncommon
  error?: string; // Error code like 'TOO_MANY_WORDS'
}

export interface AIService {
  /**
   * Generates an image hint for a word. 
   * Returns a base64 data URL or null.
   */
  generateImageHint(word: string, promptOverride?: string, apiKey?: string, endpoint?: string): Promise<string | null>;

  /**
   * Generates speech for text.
   * Returns an AudioBuffer for playback or the original text string for native fallback.
   */
  generateSpeech(text: string, apiKey?: string, endpoint?: string): Promise<AudioBuffer | string | null>;

  /**
   * Extracts the main word from an image (OCR).
   */
  extractWordFromImage(base64Image: string, apiKey?: string, endpoint?: string): Promise<string | null>;

  /**
   * Validates spelling and provides a suggestion if needed.
   */
  validateSpelling(word: string, apiKey?: string, endpoint?: string, options?: { skipLLM?: boolean; signal?: AbortSignal }): Promise<SpellingResult>;

  /**
   * Future STT interface (reserved but not activated as per request).
   */
  transcribeAudio?(audioBlob: Blob, apiKey?: string, endpoint?: string): Promise<string | null>;

  /**
   * Optimizes word selection for testing based on history and forgetting curve.
   * Returns a list of Word IDs to test.
   */
  optimizeWordSelection(
    words: WordEntry[],
    sessions: InputSession[],
    targetCount: number,
    apiKey?: string,
    endpoint?: string
  ): Promise<string[] | null>;

  /**
   * Validates if a 2-word phrase is a common collocation.
   * Returns { isCommon: boolean } - true if common, false if uncommon
   */
  validateCollocation(phrase: string, apiKey?: string, endpoint?: string, signal?: AbortSignal): Promise<{ isCommon: boolean }>;
}

export type AIProviderType = 'gemini' | 'openai';
