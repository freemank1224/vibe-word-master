import { getWordsMissingImage } from './dataService';
import { posOf } from '../utils/wordPartOfSpeech';
import { requestQueuedWordImage } from './imageGenerationQueue';
import { imageGenerationNotice, isImageQuotaExhausted } from './imageGenerationFeedback';

let shouldStop = false;

export const cancelGeneration = () => {
    shouldStop = true;
};

export const generateImagesForMissingWords = async (
    userId: string,
    logger: (message: string) => void = console.log,
    onImageUpdated?: (wordId: string, publicUrl: string) => void
) => {
    shouldStop = false;
    logger("Checking for missing images...");
    try {
        const missingWords = await getWordsMissingImage(userId);

        if (missingWords.length === 0) {
            logger("No missing images found.");
            return;
        }

        logger(`Found ${missingWords.length} words missing images. Starting generation...`);

        // Process one by one via edge function (shared storage)
        for (const word of missingWords) {
            if (shouldStop) {
                logger("Generation task stopped by user.");
                break;
            }

            let retries = 0;
            let success = false;
            const requestId = crypto.randomUUID();

            while (!success && !shouldStop && retries < 3) {
                 try {
                    logger(`Generating image for: ${word.text}...`);

                    const data = await requestQueuedWordImage(word.text, {
                        language: word.language || 'en', partOfSpeech: posOf(word), expectedUserId: userId, requestId,
                    });

                    if (data.publicUrl || data.dataUrl) {
                        const source = data.source === 'cache-hit' ? 'cache' : 'generated';
                        logger(`✓ Image ${source} for: ${word.text}`);
                        if (onImageUpdated && data.publicUrl) {
                            onImageUpdated(word.id, data.publicUrl);
                        }
                        success = true;
                    } else {
                        logger(`Failed to generate image for: ${word.text}`);
                        success = true; // Move on
                    }

                    // Standard Delay: 5 seconds
                    if (success) {
                         await new Promise(resolve => setTimeout(resolve, 5000));
                    }
                } catch (error: any) {
                    const notice = imageGenerationNotice(error);
                    if (notice) {
                        logger(`${notice.zh} / ${notice.en}`);
                        if (isImageQuotaExhausted(error)) return;
                        break;
                    }
                    const isRateLimit = error?.message?.includes('429') || error?.context?.status === 429 || error?.status === 429;

                    if (isRateLimit) {
                         logger(`Rate limit (429) for ${word.text}. Waiting 60s... (Retry ${retries + 1}/3)`);
                         await new Promise(resolve => setTimeout(resolve, 60000));
                         retries++;
                    } else {
                         logger(`Error processing word ${word.text}: ${error.message || error}`);
                         success = true; // Non-retryable error, move on
                         await new Promise(resolve => setTimeout(resolve, 5000));
                    }
                }
            }
        }
        logger("Missing image generation task completed.");
    } catch (e: any) {
        logger(`Critical error in generateImagesForMissingWords: ${e.message || e}`);
    }
};
