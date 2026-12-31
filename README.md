This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

### Local development

Use npm with a Node.js version supported by the locked Next.js and Prisma
packages (tested with Node.js 20.20.2). From a fresh checkout, run

```bash
npm ci --include=dev
```

The `postinstall` hook runs `prisma generate` using `prisma/schema.prisma`.
Generation needs no database connection. Before running the app, configure
the database URL, Clerk credentials and AI provider credentials in your
local environment. Keep secrets out of version control.

Start the development server with

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

### Regenerating Prisma Client

Run `npx prisma generate` after schema changes, after switching branches
with different schemas, or if installation scripts were skipped. Then run
`npx tsc --noEmit` to check the client imports. The generated directory
`app/generated/prisma/` is ignored by Git. Keep hand-written files outside
it and commit schema changes separately from generated output. Generation
does not apply migrations or change database contents.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Production builds and deployment

Install development dependencies in the build stage because they include the
Prisma CLI. Enable npm lifecycle scripts and use the following commands in CI
or on Vercel.

```bash
npm ci --include=dev
npm run build
```

The `prebuild` hook regenerates Prisma Client before `next build`, including
when the build reuses cached dependencies. Running `next build` directly
bypasses that hook. If hooks are disabled, run `npx prisma generate` explicitly
before type checking or building. Supply application settings through the
deployment environment. The running server needs a valid database URL.
For a self-hosted Node.js deployment, run `npm start` after building.

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
