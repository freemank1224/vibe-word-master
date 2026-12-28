import type { DialogueConnection } from './types.ts';

const errors = {
  config: ['请填写有效的 HTTPS 服务地址、模型名和 API Key。本机服务也可使用 HTTP。', 'Enter a valid HTTPS base URL, model and API key. Localhost also supports HTTP.'],
  auth: ['模型服务拒绝访问，请检查 API Key 和模型权限。', 'Access denied. Check the API key and model permissions.'],
  quota: ['模型服务已限流或额度不足，请检查个人账户。', 'Check your provider’s rate limit and remaining quota.'],
  protocol: ['请检查模型名和接口地址，确认支持 Chat Completions 和 JSON 格式。', 'Check the model and base URL for Chat Completions with JSON support.'],
  network: ['无法连接模型服务，请检查网络、接口地址和浏览器跨域访问权限。', 'Check your network, model URL and browser cross-origin permissions.'],
  timeout: ['模型服务响应超时，请稍后重试或减少题量。', 'The model timed out. Try fewer questions or try again later.'],
  provider: ['模型服务暂不可用，请稍后重试。', 'The model service is temporarily unavailable. Try again later.'],
  invalid: ['模型未返回合格的对话。请检查模型的 JSON 输出能力，或换个场景再试。', 'The model returned an invalid exercise. Check JSON support or try another scene.'],
  ambiguous: ['复核时未能确定唯一正确的词形，请重新生成或换个场景。', 'The second check could not confirm a unique answer. Try generating again or change the scene.'],
  input: ['缺少可用的单词或情景，请重新选择。', 'Select eligible words and a scene.'],
  cancel: ['已取消生成。', 'Generation cancelled.'],
} as const;

export class DialogueError extends Error {
  readonly code: keyof typeof errors;
  constructor(code: keyof typeof errors) {
    super(errors[code][0]);
    this.code = code;
  }
}

export function dialogueErrorMessage(error: unknown, isZh: boolean): string {
  const code = error instanceof DialogueError ? error.code
    : error instanceof Error && error.name === 'AbortError' ? 'cancel' : 'provider';
  return errors[code][isZh ? 0 : 1];
}

export function validateConnection(config: DialogueConnection): boolean {
  const endpoint = config.endpoint.trim();
  if (!/^[\x21-\x7e]+$/.test(config.apiKey.trim()) || !config.model.trim()
    || /[\r\n]/.test(config.model) || !/^https?:\/\//i.test(endpoint) || /[\s?#\\]/.test(endpoint)) return false;
  try {
    const url = new URL(endpoint);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return !url.username && !url.password && (url.protocol === 'https:' || local);
  } catch {
    return false;
  }
}

// Keep this separate from the application's shared AI settings. Credentials
// only go to the specified origin and never to a fallback or redirect.
export async function requestExercises(
  config: DialogueConnection, system: string, payload: object, signal: AbortSignal,
): Promise<unknown[]> {
  if (!validateConnection(config)) throw new DialogueError('config');
  signal.throwIfAborted();
  const base = config.endpoint.trim().replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
  const timeout = AbortSignal.timeout(60_000);
  const combined = AbortSignal.any([signal, timeout]);
  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: combined,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey.trim() },
      body: JSON.stringify({
        model: config.model.trim(),
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: JSON.stringify(payload) },
        ],
        response_format: { type: 'json_object' },
        stream: false,
      }),
    });
    combined.throwIfAborted();
    if (!response.ok) {
      if ([401, 403].includes(response.status)) throw new DialogueError('auth');
      if ([402, 429].includes(response.status)) throw new DialogueError('quota');
      throw new DialogueError(response.status >= 500 ? 'provider' : 'protocol');
    }
    const data = await response.json();
    combined.throwIfAborted();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new DialogueError('invalid');
    const result = JSON.parse(content);
    if (!Array.isArray(result?.items)) throw new DialogueError('invalid');
    return result.items;
  } catch (error) {
    signal.throwIfAborted();
    if (timeout.aborted) throw new DialogueError('timeout');
    // Never render an upstream body, URL, model output or fetch exception.
    if (error instanceof DialogueError) throw error;
    throw new DialogueError(error instanceof SyntaxError ? 'invalid' : 'network');
  }
}
