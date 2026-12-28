// Dedicated worker. The main thread sends one model, then one message per
// uncached word. Separate reply ports keep simultaneous preloaders independent.
import { createVocaRuntime, type VocaRuntime } from '../vendor/tiny-voca/index.ts';

let runtime: VocaRuntime;
self.onmessage = async ({ data, ports }: MessageEvent) => {
  const [reply] = ports;
  try {
    if (data instanceof ArrayBuffer) {
      runtime = await createVocaRuntime(data);
      reply.postMessage({ ready: true });
    } else {
      const { ids, stress } = runtime.phonemize(data.word);
      const wav = runtime.toWav(runtime.synthesize(ids, stress, { speed: data.speed, voice: data.voice }));
      reply.postMessage({ wav }, [wav]);
    }
  } catch (error) {
    reply.postMessage({ error: String(error) });
  } finally {
    reply.close();
  }
};
