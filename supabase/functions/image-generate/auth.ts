type VerifiedUser = { id: string; is_anonymous?: boolean };

/** Require a verified, non-anonymous Supabase Auth user, not the public anon key. */
export async function getImageRequestUserId(
  authorization: string | null,
  getUser: (token: string) => Promise<VerifiedUser | null>,
): Promise<string | null> {
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;

  try {
    const user = await getUser(match[1]);
    return user?.id && user.is_anonymous !== true ? user.id : null;
  } catch {
    // Fail closed if the auth service cannot verify the token.
    return null;
  }
}
