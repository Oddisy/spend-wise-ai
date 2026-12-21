import { z } from 'zod';
import { isSupportedAmount } from './finance/money';

export const expenseCategory = z.enum([
  'Food', 'Transportation', 'Entertainment', 'Shopping', 'Bills', 'Healthcare', 'Other',
]);

export const descriptionLimit = 500;
const description = z.string().max(descriptionLimit).trim().min(1)
  .refine(value => !value.includes('\0'));

export const suggestionBody = z.strictObject({ description });

// Require the entire input to be a decimal and preserve its cents through Float conversion.
const amount = z.string().regex(/^\d+(?:\.\d{1,2})?$/)
  .refine(value => {
    const [whole, fraction = ''] = value.split('.');
    const canonical = `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(2, '0')}`;
    return Number(value).toFixed(2) === canonical;
  })
  .transform(Number)
  .pipe(z.number().finite().nonnegative().refine(isSupportedAmount));

export const expenseInput = z.object({
  text: description,
  amount,
  category: expenseCategory,
  date: z.iso.date().refine(value => !value.startsWith('0000-'))
    .transform(value => new Date(`${value}T12:00:00.000Z`)),
});
