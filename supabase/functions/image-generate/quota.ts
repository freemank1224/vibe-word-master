export type ImageGenerationReservation =
  | { status: 'reserved'; reservation_id: string }
  | { status: 'completed' | 'in_progress' | 'quota_exhausted' | 'quota_busy' | 'request_conflict' };

type ImageGenerationOperations = {
  force: boolean;
  headers: HeadersInit;
  lookupCached: () => Promise<Response | null>;
  reserve: () => Promise<ImageGenerationReservation>;
  finish: (reservationId: string, succeeded: boolean) => Promise<boolean>;
  generate: () => Promise<Response>;
};

/** Reusing a shared picture is free. Only the holder of a reserved slot may call a provider. */
export async function generateWithinImageQuota({
  force, headers, lookupCached, reserve, finish, generate,
}: ImageGenerationOperations): Promise<Response> {
  const reject = (status: number, code: string, error: string) =>
    Response.json({ code, error }, { status, headers });

  if (!force) {
    const cached = await lookupCached();
    if (cached) return cached;
  }

  const reservation = await reserve();
  switch (reservation.status) {
    case 'quota_exhausted':
      return reject(403, 'IMAGE_QUOTA_EXHAUSTED', 'Your free allowance of 10 image generations has been used up.');
    case 'in_progress':
    case 'quota_busy':
      return reject(409, 'IMAGE_GENERATION_IN_PROGRESS', 'Image generation is already in progress. Please try again shortly.');
    case 'completed':
      return await lookupCached() ?? reject(409, 'IMAGE_GENERATION_ALREADY_COMPLETED', 'This image request has already completed.');
    case 'request_conflict':
      return reject(409, 'IMAGE_REQUEST_CONFLICT', 'This request ID was already used for a different image.');
    case 'reserved':
      if (reservation.reservation_id) break;
      // An invalid or missing reservation must never authorize a provider call.
    default:
      throw new Error('Could not reserve image quota');
  }

  const settle = async (succeeded: boolean) => {
    // The DB operation is idempotent. If a commit response got lost, the same
    // reservation token can safely confirm it once more.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (await finish(reservation.reservation_id, succeeded)) return;
        break; // This invocation no longer owns the slot.
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }
    throw new Error('Could not finalize image quota');
  };

  let response: Response;
  try {
    response = await generate();
  } catch (error) {
    await settle(false);
    throw error;
  }
  await settle(response.ok);
  return response;
}
