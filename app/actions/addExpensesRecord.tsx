'use server';
import { auth } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';
import { checkUser } from '@/lib/checkuser';
import { db } from '@/lib/db';
import { descriptionLimit, expenseInput } from '@/lib/expenseValidation';

interface RecordResult {
  data?: { text: string; amount: number; category: string; date: string };
  error?: string;
}

async function addExpenseRecord(formData: FormData): Promise<RecordResult> {
  try {
    const { userId } = await auth();
    if (!userId) return { error: 'Please sign in to add an expense.' };

    const parsed = expenseInput.safeParse({
      text: formData.get('text'),
      amount: formData.get('amount'),
      category: formData.get('category'),
      date: formData.get('date'),
    });
    if (!parsed.success) {
      const messages: Record<string, string> = {
        text: `Enter a description of 1–${descriptionLimit} characters.`,
        amount: 'Enter a non-negative amount with up to two decimal places.',
        category: 'Choose a supported category.',
        date: 'Enter a valid calendar date.',
      };
      return { error: messages[String(parsed.error.issues[0]?.path[0])] ?? 'Invalid expense.' };
    }

    const user = await checkUser(userId);
    if (!user) {
      return { error: 'Unable to verify your account. Check your primary email or contact support.' };
    }

    const record = await db.record.create({
      data: { ...parsed.data, userId },
      select: { text: true, amount: true, category: true, date: true },
    });

    revalidatePath('/');
    revalidatePath('/dashboard');
    revalidatePath('/expense-chart');
    return { data: { ...record, date: record.date.toISOString() } };
  } catch {
    console.error('Expense creation failed');
    return { error: 'An unexpected error occurred while adding the expense record.' };
  }
}

export default addExpenseRecord;
