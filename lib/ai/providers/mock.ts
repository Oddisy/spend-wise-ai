import { AIError, type Failure, type Provider } from '../contracts';

// Tests can inject failures without credentials, timers or network calls.
export function mockProvider(failure?: Failure): Provider {
  return {
    async complete(request, signal) {
      if (signal.aborted) throw new AIError('cancelled');
      if (failure) throw new AIError(failure);
      if (request.feature === 'category') {
        const category = /\b(rice|lunch|dinner|groceries)\b/i.test(request.input) ? 'Food'
          : /\b(bus|taxi|danfo|keke)\b/i.test(request.input) ? 'Transportation' : null;
        return { text: JSON.stringify({ category }) };
      }
      const message = 'Review your recorded expenses and check for missing entries.';
      return { text: JSON.stringify(request.feature === 'insights'
        ? { insights: [{ evidenceId: 'total', message }] }
        : { message }) };
    },
  };
}
