'use server';
import { ensureUser } from '@/lib/checkuser';
import { descriptionLimit, expenseInput } from '@/lib/expenseValidation';
import { db } from '@/lib/db';
import { revalidatePath } from 'next/cache';
import { auth } from '@clerk/nextjs/server';

interface RecordData {
  text: string;
  amount: number;
  category: string;
  date: string;
}

interface RecordResult {
  data?: RecordData;
  error?: string;
}

async function addExpenseRecord(formData: FormData): Promise<RecordResult> {
  try {
    const { userId } = await auth();
    if (!userId) {
      return {
        error: 'Sign in required. Please sign in to view your insights.',
      };
    }

    const parsed = expenseInput.safeParse({
      text: formData.get('text'),
      amount: formData.get('amount'),
      category: formData.get('category'),
      date: formData.get('date'),
    });
    if (!parsed.success) {
      const messages: Record<string, string> = {
        text: `Enter a description between 1 and ${descriptionLimit} characters.`,
        amount: 'Enter a non-negative amount with up to two decimal places.',
        category: 'Choose a supported category.',
        date: 'Enter a valid calendar date.',
      };
      return { error: messages[String(parsed.error.issues[0]?.path[0])] ?? 'Invalid expense.' };
    }

    await ensureUser(userId);

    const { text, amount, category, date } = await db.record.create({
      select: { text: true, amount: true, category: true, date: true },
      data: { ...parsed.data, userId },
    });

    revalidatePath('/');
    return { data: { text, amount, category, date: date.toISOString() } };
  } catch {
    return {
      error: 'An unexpected error occurred while adding the expense record.',
    };
  }
}

export default addExpenseRecord;
