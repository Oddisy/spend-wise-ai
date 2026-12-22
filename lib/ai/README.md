# SpendWise AI configuration

The server reads AI settings on demand. Missing or invalid settings leave expense
entry and deterministic analysis available. No provider is selected implicitly.
A missing key or a failed request never switches providers or enables demo data.

## Local setup

Use the AI entries in [the example file](../../.env.example) as a guide.
Add only the settings you need to your ignored local environment, keeping
existing Clerk and database settings intact. Restart Next.js after changes.
Never use a NEXT_PUBLIC_ prefix for secrets.

| AI_PROVIDER | Required settings | Behaviour |
| --- | --- | --- |
| mock | None beyond the provider choice in development | Offline demo labels, deterministic synthetic suggestions, no model requests |
| openai | OPENAI_API_KEY and OPENAI_MODEL | Direct Responses API, strict schema by default, store disabled |
| openrouter | OPENROUTER_API_KEY and OPENROUTER_MODEL | OpenRouter Chat Completions, prompt-based JSON by default |

If the old OPENAI_API_KEY holds an OpenRouter key, confirm its issuer in your
provider dashboard. In a private editor rename the variable to OPENROUTER_API_KEY
without displaying its value in a terminal, log or chat. Remove duplicate entries.
Reserve OPENAI_API_KEY for a separate OpenAI-issued credential. Update deployment
secrets separately if applicable. Rotate credentials if they have been exposed.

Choose an explicit compatible model. Check its supported parameters, availability
and cost with the issuer before selecting a live provider. Opening an insights
page with positive recorded spending can trigger a live request. No model is
assumed to be free. To keep inference offline, select mock.

For OpenAI, choose a Responses-compatible model. OPENAI_STRUCTURED_OUTPUTS
defaults to true. Set it to false for a compatible text-only model that lacks
schema support. For OpenRouter, enable OPENROUTER_STRUCTURED_OUTPUTS only after
confirming endpoint support. This also requires parameter-compatible routing.
Local Zod validation and evidence checks always apply. See the official guides
for [OpenAI structured output](https://developers.openai.com/api/docs/guides/structured-outputs),
[OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
and [OpenRouter structured output](https://openrouter.ai/docs/guides/features/structured-outputs).

## Request limits

Each authenticated user gets separate fixed windows of 60 seconds starting
with the first request. Set positive integer limits per feature.
AI_LIMIT_CATEGORY defaults to 20, AI_LIMIT_INSIGHTS to 5 and AI_LIMIT_ANSWER
to 10. A retry belongs to the same logical request. Local quota exhaustion
returns HTTP 429 and Retry-After on the category route. Server actions return
a user-facing limit message.

AI_RATE_LIMIT_STORE=memory works only in development and tests. Its counters
reset on restart and cannot coordinate multiple instances. In production set
AI_RATE_LIMIT_STORE=redis, UPSTASH_REDIS_REST_URL to the HTTPS endpoint origin
and UPSTASH_REDIS_REST_TOKEN to a server-only token for an existing
[Upstash-compatible Redis REST service](https://upstash.com/docs/redis/features/restapi).
All instances must use the same store and limits. The store must support
EVAL with INCR, EXPIRE and TTL. The key uses a pseudonymous hash of the Clerk
ID scoped by feature. No transaction data goes to Redis. Missing or failing
protection blocks inference in production, including demo mode.

## Grounded observations and recommendations

The model selects an `evidenceId` and a `recommendationId` for each observation.
The server constructs the financial statement from the user's current summary
and looks up a separate general record-keeping suggestion. A null
`recommendationId` shows only the observation and an abstention notice.
Follow-ups recompute the summary, restrict the response to the requested ID
and explain the calculation with server-authored text. No model prose is displayed.

Empty or zero-spending periods skip inference. With just one positive spending
day, the app limits the response to one observation and explains why the data
cannot establish a pattern. Other periods allow up to three distinct observations.
No period supports claims about budgets, trends or prior periods.

Providers with native structured outputs receive the same selection constraints
used by local Zod validation. Invalid IDs, unexpected fields or a duplicate
observation invalidate the entire response. Validation failures go directly to
the existing unavailable state. Only transient transport errors are retried.

## Reliability and privacy

The service allows 1.5 seconds for the limiter and 8 seconds per provider attempt,
within a 14-second inference deadline. There is at most one retry after 250 ms
for network failures, timeouts and server errors. SDK retries are disabled.
An abort stops local waiting but cannot guarantee that a remote provider stops
work or billing.

Only the category request includes the submitted description. Analytics send
the [verified financial summary](../finance/README.md) and, for follow-ups,
a validated evidence ID. Aggregate totals are still sensitive. OpenAI requests
set store to false. This does not guarantee zero retention. Review provider
data policies before enabling live inference.

Each ai.inference event contains only configured provider and model, feature,
elapsed milliseconds, retry count, validation status, success, error category
and reported token counts for the final response. Missing counts are null.
These events do not estimate costs or capture raw inputs or outputs.

Run `npm run test:ai`, `npm run test:security`, `npm run test:finance` and
`npm run test:grounding`.
Tests use simulated dependencies, including an offline fetch transport for the
installed SDK. They do not validate a live provider account or Redis deployment.
