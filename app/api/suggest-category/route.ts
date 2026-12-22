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
    const result = await categorizeExpense(userId, parsed.data.description, req.signal);
    if (result.status === 'rate_limited') {
      return NextResponse.json(result, {
        status: 429,
        headers: result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : undefined,
      });
    }
    if (result.status === 'unavailable') return NextResponse.json(result, { status: 503 });
    if (result.status === 'invalid_output') return NextResponse.json(result, { status: 502 });
    return NextResponse.json(result);
  } catch {
    console.error('Category suggestion request failed');
    return NextResponse.json(
      { status: 'unavailable' },
      { status: 500 }
    );
  }
}
