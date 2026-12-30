import { currentUser } from '@clerk/nextjs/server';
import { db } from './db';

export async function ensureUser(userId: string): Promise<void> {
  const findUser = () =>
    db.user.findUnique({
      where: { clerkUserid: userId },
      select: { clerkUserid: true },
    });

  if (await findUser()) return;

  const profile = await currentUser();
  const primary = profile?.primaryEmailAddress;
  if (
    profile?.id !== userId ||
    primary?.verification?.status !== 'verified' ||
    !primary.emailAddress.trim()
  ) {
    throw new Error('Verified Clerk profile required');
  }

  // PostgreSQL can reject a duplicate on either Clerk ID or email.
  const { count } = await db.user.createMany({
    data: {
      clerkUserid: userId,
      email: primary.emailAddress.trim().toLowerCase(),
      name: [profile.firstName, profile.lastName].filter(Boolean).join(' ') || null,
      imageUrl: profile.imageUrl,
    },
    skipDuplicates: true,
  });

  // Only a concurrent insert for this same Clerk ID permits the expense.
  if (count === 0 && !(await findUser())) {
    throw new Error('Unable to provision user');
  }
}
