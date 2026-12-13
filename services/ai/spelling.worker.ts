import { LocalProvider } from './localProvider.ts';
import type { SpellingTask } from './spellingClient.ts';

const provider = new LocalProvider();
self.onmessage = async ({ data }: MessageEvent<SpellingTask & { id: number }>) => {
  const { id } = data;
  try {
    let result;
    switch (data.method) {
      case 'preload':
        result = await provider.preload();
        break;
      case 'validateImportWords':
        result = await provider.validateImportWords(data.input);
        break;
      default:
        result = await provider[data.method](data.input);
    }
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : 'Local spelling check failed' });
  }
};
