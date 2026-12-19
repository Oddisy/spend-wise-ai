'use server';
import { db } from '@/lib/db';
import { auth } from '@clerk/nextjs/server';

async function getRecords(): Promise<{
  records?: { date: Date; amount: number }[];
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
      orderBy: {
        date: 'desc', // Sort by the `date` field in descending order
      },
      take: 10, // Limit the request to 10 records
    });

    return { records };
  } catch {
    console.error('Chart expense retrieval failed');
    return { error: 'Database error' };
  }
}

export default getRecords;
