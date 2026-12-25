# @tempo/api-client

Typed client for the Tempo API (ADR-0024). Types are generated from `contracts/openapi/tempo-api.v1.yaml` by
`openapi-typescript`; calls go through `openapi-fetch`.

```ts
import { createTempoClient, unwrap } from "@tempo/api-client";

const api = createTempoClient({ baseUrl: import.meta.env.VITE_API_URL, getAccessToken: () => session.accessToken });
const me = await unwrap(api.GET("/api/v1/me")); // typed data, or throws TempoApiError
await unwrap(api.POST("/api/v1/invitations/accept", { body: { token } })); // the token from location.hash
```

- Every request gets `X-Correlation-Id`, and the token as `Authorization: Bearer`, or as `X-Tempo-Authorization`
  with `authHeader: "X-Tempo-Authorization"` when the API is reached through CloudFront.
- `TempoApiError` carries `status`, the Problem `code`, `correlationId` and `retryAfterSeconds` (on 429).

## Error reports

`@tempo/api-client/errors` tells the API about errors the app's user met (`POST /api/v1/client-errors`). Each app's
`main.tsx` starts it in a built app only, so tests and a developer's machine send nothing. It sends the route's pattern,
the error and its frames, five reports a page load at most. **Never put a person's data in an `Error`'s message:** quoted
text, Hebrew, addresses, numbers and tokens are taken out, but a bare Latin name cannot be recognised.

## When the contract changes

```sh
pnpm --filter @tempo/api-client generate   # rewrites src/generated/schema.ts
```

Commit the result with the contract change. The Frontend CI job fails when the file is out of date.
