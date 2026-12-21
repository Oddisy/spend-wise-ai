import OpenAI from 'openai';
import { expenseCategory } from './expenseValidation';
import { evidenceFor, type FinancialSummary } from './finance/summary';
import { z } from 'zod';

const openai = new OpenAI({
  logLevel: 'off',
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY,
  defaultHeaders: {
    'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    'X-Title': 'spend-wise-ai',
  },
});

const MODEL_CANDIDATES = [
  process.env.OPENROUTER_MODEL,
  'openrouter/auto',
  'meta-llama/llama-3.1-8b-instruct',
  'mistralai/mistral-small-3.2-24b-instruct:free',
].filter(Boolean) as string[];

async function createChatCompletionWithFallback(params: {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  temperature: number;
  max_tokens: number;
}) {
  let lastError: unknown;

  for (const model of MODEL_CANDIDATES) {
    try {
      return await openai.chat.completions.create({
        model,
        messages: params.messages,
        temperature: params.temperature,
        max_tokens: params.max_tokens,
      });
    } catch (error) {
      lastError = error;
      console.warn('AI completion attempt failed');
    }
  }

  throw lastError ?? new Error('No AI models available');
}



export async function categorizeExpense(description: string): Promise<string> {
  try {
    const completion = await createChatCompletionWithFallback({
      messages: [
        {
          role: 'system',
          content:
            `You are an expense categorization AI. Categorize expenses into one of these categories: ${expenseCategory.options.join(', ')}. Respond with only the category name.`,
        },
        {
          role: 'user',
          content: `Categorize this expense: "${description}"`,
        },
      ],
      temperature: 0.1,
      max_tokens: 20,
    });

    const rawCategory = completion.choices[0].message.content?.trim();
    const cleanedCategory = rawCategory?.replace(/<[^>]+>/g, '').trim();

    const category = expenseCategory.safeParse(cleanedCategory);
    return category.success ? category.data : 'Other';
  } catch {
    console.error('Expense categorisation failed');
    return 'Other';
  }
}

export interface AIInsight {
  id: string;
  type: 'warning' | 'info' | 'success' | 'tip';
  title: string;
  message: string;
  evidenceId?: string;
}

const instructions = `Explain only recorded spending in the given period. The start is inclusive and the end is exclusive.
All amounts and percentages have already been calculated. Never calculate, change or invent figures.
Never assume a budget, income, savings goals, past periods, trends, affordability or complete logging.
Use only non-null metrics. Spending days have a positive total. Do not infer habits from sparse data. Offer a practical educational suggestion without judgement.
Write plain English without figures, spelled-out numbers, currency or percentages. The app displays the verified fact separately.`;

// Reject numerical prose as well as digits. This is a guard for English output,
// not a semantic check of the model's advice.
const numericWords = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|trillions?|half|halves|thirds?|quarters?|double[ds]?|triple[ds]?|twice|percent(?:age)?|per cent|dollars?|cents?|naira|kobo)\b/i;
const explanation = z.string().trim().min(1).max(400)
  .transform(text => text.normalize('NFKC'))
  .refine(text => /[a-z]/i.test(text) && !/[\p{N}\p{Sc}\p{Cf}%{}[\]]/u.test(text))
  .refine(text => !numericWords.test(text));
const suggestions = z.array(z.object({
  evidenceId: z.string().max(60),
  message: explanation,
}).strict()).min(1).max(3);

export async function generateExpenseInsights(summary: FinancialSummary): Promise<AIInsight[]> {
  try {
    const completion = await createChatCompletionWithFallback({
      messages: [
        {
          role: 'system',
          content: instructions + `
Return only a JSON array of one to three distinct suggestions. Each object must have exactly
"evidenceId" (a key from metrics or an id from categories) and "message" (one short explanation).
Use fewer suggestions when evidence is limited.`,
        },
        { role: 'user', content: JSON.stringify(summary) },
      ],
      temperature: 0.2,
      max_tokens: 500,
    });
    const raw = completion.choices[0].message.content?.trim() ?? '';
    const json = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = suggestions.parse(JSON.parse(json));
    const seen = new Set<string>();
    return parsed.map(({ evidenceId, message }) => {
      const fact = evidenceFor(summary, evidenceId);
      if (!fact || seen.has(evidenceId)) throw new Error('Invalid evidence reference');
      seen.add(evidenceId);
      return { id: `ai-${Date.now()}-${evidenceId}`, type: 'tip', title: fact, message, evidenceId };
    });
  } catch {
    console.error('AI insight generation failed');
    return [{
      id: 'fallback-1', type: 'info', title: 'AI Analysis Unavailable',
      message: 'Unable to generate personalised insights right now. Please try again later.',
    }];
  }
}

export async function generateAIAnswer(evidenceId: string, summary: FinancialSummary): Promise<string> {
  const fact = evidenceFor(summary, evidenceId);
  if (!fact) return 'This fact is unavailable. Please refresh your insights.';
  try {
    const completion = await createChatCompletionWithFallback({
      messages: [
        {
          role: 'system',
          content: instructions + ' Explain the selected evidenceId in two short plain-text sentences.',
        },
        { role: 'user', content: JSON.stringify({ evidenceId, summary }) },
      ],
      temperature: 0.2,
      max_tokens: 200,
    });
    const text = explanation.parse(completion.choices[0].message.content);
    return `${fact} ${text}`;
  } catch {
    console.error('AI answer generation failed');
    return 'Unable to explain this insight right now. Please try again later.';
  }
}
