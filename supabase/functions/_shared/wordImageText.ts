import createTesseract from 'npm:tesseract.js-core@6.0.0/tesseract-core-simd-lstm.wasm.js';
import { assessRecognizedImageText, type WordImageTextAssessment } from './wordImageTextPolicy.ts';

type WordImageTextInspector = (bytes: Uint8Array, word: string) => WordImageTextAssessment;

const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const READING_PATH = '/input'; // SetImageFile reads this path in tesseract.js-core.

let inspectorPromise: Promise<WordImageTextInspector> | undefined;

async function initializeInspector(): Promise<WordImageTextInspector> {
  const [tesseract, modelResponse] = await Promise.all([
    createTesseract({ print: () => {}, printErr: () => {} }),
    fetch(MODEL_URL, { signal: AbortSignal.timeout(10_000) }),
  ]);
  if (!modelResponse.ok || !modelResponse.body) throw new Error('Word image OCR model is unavailable');
  const modelData = modelResponse.body.pipeThrough(new DecompressionStream('gzip'));
  tesseract.FS.writeFile('/eng.traineddata', new Uint8Array(await new Response(modelData).arrayBuffer()));
  const api = new tesseract.TessBaseAPI();
  if (api.Init('/', 'eng', 1) !== 0) throw new Error('Word image OCR initialization failed');
  api.SetPageSegMode(11); // Sparse text can appear anywhere inside the scene.

  return (bytes, word) => {
    tesseract.FS.writeFile(READING_PATH, bytes);
    try {
      if (api.SetImageFile(1, 0) !== 0 || api.Recognize(null) !== 0) return 'unavailable';
      return assessRecognizedImageText(api.GetTSVText(0), word);
    } finally {
      api.Clear();
      tesseract.FS.unlink(READING_PATH);
    }
  };
}

export async function getWordImageTextInspector(): Promise<WordImageTextInspector | null> {
  const pending = inspectorPromise ??= initializeInspector();
  try {
    return await pending;
  } catch {
    if (inspectorPromise === pending) inspectorPromise = undefined;
    return null;
  }
}

export function inspectWordImageText(
  image: string | Uint8Array,
  inspector: WordImageTextInspector | null,
  word: string,
): WordImageTextAssessment {
  if (!inspector) return 'unavailable';
  try {
    let bytes: Uint8Array;
    if (typeof image === 'string') {
      const separator = image.indexOf(',');
      const byteCount = (image.length - separator - 1) * 3 / 4;
      if (separator === -1 || byteCount > MAX_IMAGE_BYTES + 2
        || !/^data:image\/(?:png|jpeg|webp);base64$/i.test(image.slice(0, separator))) return 'unavailable';
      bytes = Uint8Array.from(atob(image.slice(separator + 1)), char => char.charCodeAt(0));
    } else {
      bytes = image;
    }
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return 'unavailable';
    return inspector(bytes, word);
  } catch {
    return 'unavailable';
  }
}
