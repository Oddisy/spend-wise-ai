'use server';
import { db } from '@/lib/db';
import type { Record } from '@/types/Record';
import { auth } from '@clerk/nextjs/server';

async function getRecords(): Promise<{
  records?: Pick<Record, 'date' | 'amount'>[];
  error?: string;
}> {
  const { userId } = await auth();
  if (!userId) {
    return { error: 'User not found' };
  }

  try {
    const records = await db.record.findMany({
      where: { userId },
      select: { date: true, amount: true },
      orderBy: { date: 'desc' },
      take: 10,
    });

    return { records };
  } catch {
    return { error: 'Database error' };
  }
}

export default getRecords;
