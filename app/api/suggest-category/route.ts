import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { descriptionLimit, suggestionBody } from '@/lib/expenseValidation';

export async function POST(req: Request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = suggestionBody.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: `Provide a valid description of 1–${descriptionLimit} characters.` },
        { status: 400 }
      );
    }

    // Initialise the AI client only after authentication and validation.
    const { categorizeExpense } = await import('@/lib/ai');
    const category = await categorizeExpense(parsed.data.description);
    return NextResponse.json({ category });
  } catch {
    console.error('Category suggestion request failed');
    return NextResponse.json(
      { category: 'Other', error: 'Unable to suggest category at this time' },
      { status: 500 }
    );
  }
}
