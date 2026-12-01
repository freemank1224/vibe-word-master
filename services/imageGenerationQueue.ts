import { requestImageGenerationViaEdge, type ImageGenerationEdgeRequest, type ImageGenerationEdgeResult } from './imageGenerationEdge';

type QueueTask = {
  request: ImageGenerationEdgeRequest;
  resolve: (value: ImageGenerationEdgeResult) => void;
  reject: (reason?: any) => void;
};

class ImageGenerationQueue {
  private queue: QueueTask[] = [];
  private busy = false;
  private pending = new Map<string, Promise<ImageGenerationEdgeResult>>();

  private pump() {
    if (this.busy || this.queue.length === 0) return;

    const task = this.queue.shift();
    if (!task) return;

    this.busy = true;

    void requestImageGenerationViaEdge(task.request)
      .then((result) => {
        task.resolve(result);
      })
      .catch((error) => {
        task.reject(error);
      })
      .finally(() => {
        this.busy = false;
        this.pump();
      });
  }

  enqueue(word: string, options?: Omit<ImageGenerationEdgeRequest, 'word'>): Promise<ImageGenerationEdgeResult> {
    const text = (word || '').trim();
    if (!text) {
      return Promise.reject(new Error('Word is empty'));
    }

    const requestId = options?.requestId || crypto.randomUUID();
    const key = `${options?.expectedUserId || ''}:${requestId}`;
    const existing = this.pending.get(key);
    if (existing) return existing;
    const result = new Promise<ImageGenerationEdgeResult>((resolve, reject) => {
      this.queue.push({
        request: { ...options, word: text, requestId },
        resolve,
        reject,
      });

      this.pump();
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, result);
    return result;
  }

  getSnapshot() {
    return {
      pendingCount: this.queue.length,
      busyProviders: this.busy ? ['edge'] : [],
      mode: 'edge-function',
      primaryUnavailableUntil: null,
      providers: [{ id: 'edge', baseUrl: 'supabase/functions/v1/image-generate', model: 'server-managed', hasApiKey: true }],
    };
  }
}

const imageGenerationQueue = new ImageGenerationQueue();

export const requestQueuedWordImage = (word: string, options?: Omit<ImageGenerationEdgeRequest, 'word'>) => {
  return imageGenerationQueue.enqueue(word, options);
};

export const getImageGenerationQueueSnapshot = () => imageGenerationQueue.getSnapshot();
