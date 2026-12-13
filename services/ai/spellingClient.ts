import { createLazyResource } from '../../utils/lazyResource.ts';
import type { LocalProvider } from './localProvider.ts';
import type { SpellingResult } from './types.ts';

export type SpellingTask =
  | { method: 'preload' }
  | { method: 'validateSpelling' | 'validatePhrase'; input: string }
  | { method: 'validateImportWords'; input: string[] };

type Job = {
  finish: (result: unknown) => void;
  fail: (error: Error) => void;
};

// Keep nspell and the parsed dictionary off the render thread. If workers are
// unavailable (e.g. CSP), load the very same implementation on demand.
export class SpellingClient {
  private readonly loadFallback = createLazyResource(() =>
    import('./localProvider.ts').then(({ LocalProvider }) => new LocalProvider()));
  private worker: Worker | null | undefined;
  private nextId = 0;
  private readonly jobs = new Map<number, Job>();

  private stop(worker: Worker, reason: Error, retry: boolean) {
    if (worker !== this.worker) return;
    this.worker = retry ? undefined : null;
    worker.terminate();
    for (const job of this.jobs.values()) job.fail(reason);
    this.jobs.clear();
  }

  private getWorker() {
    if (this.worker !== undefined) return this.worker;
    if (typeof Worker === 'undefined') return null;
    try {
      const worker = new Worker(new URL('./spelling.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const job = this.jobs.get(data.id);
        if (!job) return;
        this.jobs.delete(data.id);
        if (data.error) job.fail(new Error(data.error));
        else job.finish(data.result);
      };
      worker.onerror = worker.onmessageerror = () => this.stop(worker, new Error('Spelling worker unavailable'), false);
      this.worker = worker;
    } catch {
      this.worker = null;
    }
    return this.worker;
  }

  private async run<T>(task: SpellingTask, fallback: (local: LocalProvider) => Promise<T>): Promise<T> {
    const worker = this.getWorker();
    if (!worker) return fallback(await this.loadFallback());
    const id = ++this.nextId;
    // The provider has its own 8s dictionary budget. Also cover a stalled
    // worker script or computation without re-running a slow job on the UI.
    const timer = setTimeout(() => this.stop(worker, new Error('Spelling worker timed out'), true), 10_000);
    try {
      return await new Promise<T>((resolve, reject) => {
        this.jobs.set(id, { finish: value => resolve(value as T), fail: reject });
        worker.postMessage({ id, ...task });
      });
    } catch (error) {
      if (this.worker === null) return fallback(await this.loadFallback());
      throw error;
    } finally {
      clearTimeout(timer);
      this.jobs.delete(id);
    }
  }

  preload() {
    return this.run({ method: 'preload' }, local => local.preload());
  }

  validateSpelling(input: string): Promise<SpellingResult> {
    return this.run({ method: 'validateSpelling', input }, local => local.validateSpelling(input));
  }

  validatePhrase(input: string): Promise<SpellingResult> {
    return this.run({ method: 'validatePhrase', input }, local => local.validatePhrase(input));
  }

  async validateImportWords(words: string[]) {
    const accepted: string[] = [];
    // Yield between chunks so a long import cannot monopolize the worker.
    for (let i = 0; i < words.length; i += 64) {
      const input = words.slice(i, i + 64);
      const chunk = await this.run({ method: 'validateImportWords', input }, local => local.validateImportWords(input));
      accepted.push(...chunk);
    }
    return accepted;
  }
}
