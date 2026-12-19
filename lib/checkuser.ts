import { currentUser } from '@clerk/nextjs/server';
import { db } from './db';

// userId must come from the server's Clerk session, never from form data.
export async function checkUser(userId: string) {
  const lookup = {
    where: { clerkUserid: userId },
    select: { clerkUserid: true },
  };
  const existing = await db.user.findUnique(lookup);
  if (existing) return existing;

  const user = await currentUser();
  const primary = user?.primaryEmailAddress;
  const email = primary?.emailAddress.trim().toLowerCase();
  if (user?.id !== userId || !email || primary?.verification?.status !== 'verified') {
    return null;
  }

  try {
    return await db.user.create({
      data: { clerkUserid: userId, email, name: user.fullName, imageUrl: user.imageUrl },
      select: lookup.select,
    });
  } catch (error) {
    if (typeof error !== 'object' || !error || !('code' in error) || error.code !== 'P2002') {
      throw error;
    }
    // Concurrent first writes may race. An email collision alone cannot prove ownership.
    return db.user.findUnique(lookup);
  }
}
