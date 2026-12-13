const messages = {
  IMAGE_GENERATION_TIMEOUT: {
    en: 'Image generation timed out. You can keep studying. Check your library before trying again.',
    zh: '等待图片超时，可以继续学习。重试前请先查看词库，避免重复生成。',
  },
  IMAGE_QUOTA_EXHAUSTED: {
    en: 'You’ve used all 10 free image generations. You can still add words and meanings.',
    zh: '10 张免费生图额度已用完。你仍可以添加单词和释义。',
  },
  IMAGE_GENERATION_IN_PROGRESS: {
    en: 'An image is still being generated. Please try again after it finishes.',
    zh: '图片正在生成，请等生成结束后再试。',
  },
  IMAGE_GENERATION_ALREADY_COMPLETED: {
    en: 'This request already generated an image. Refresh your word library to check for it.',
    zh: '这次请求已经生成过图片，请刷新词库查看。',
  },
};

type ImageGenerationCode = keyof typeof messages;

export class ImageGenerationError extends Error {
  readonly code: ImageGenerationCode;

  constructor(code: ImageGenerationCode) {
    super(messages[code].en);
    this.code = code;
  }
}

export const imageGenerationNotice = (error: unknown) =>
  error instanceof ImageGenerationError ? messages[error.code] : undefined;

export const isImageQuotaExhausted = (error: unknown) =>
  error instanceof ImageGenerationError && error.code === 'IMAGE_QUOTA_EXHAUSTED';

// Supabase wraps non-2xx responses in FunctionsHttpError. The code is in the
// response body, while error.message is the same for every HTTP failure.
export async function decodeImageGenerationError(error: { message?: string; context?: Response }): Promise<Error> {
  if (error.context && typeof error.context.json === 'function') {
    try {
      const payload = await error.context.json();
      if (typeof payload?.code === 'string' && Object.hasOwn(messages, payload.code)) {
        return new ImageGenerationError(payload.code as ImageGenerationCode);
      }
    } catch {
      // Non-JSON gateway errors still use the normal generation failure path.
    }
  }
  return error instanceof Error ? error : new Error(error.message || 'Image generation failed');
}
