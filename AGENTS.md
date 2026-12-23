# AGENTS.md

Instructions for agents working in this repository.

Before writing, reviewing, or refactoring code, read
`.opencode/skill/node-typescript-best-practices/SKILL.md` and apply it. This
file wins when a project convention, command, or path conflicts with that
skill.

## Project summary

`backendmascotas` is a GraphQL pets API built with Apollo Server and Prisma ORM
on PostgreSQL. It runs as a standalone Express server and as Azure Functions.
The current domain has `User`, `PetLost`, `PetLostAnalysis` (1 to 1 with
`PetLost`), and `PhotoPetLost` entities with list,
get by id, and create operations, plus a dedicated HTTP endpoint that validates
image uploads and stores them in Tigris (S3-compatible object storage).

## Stack and versions

- TypeScript ESM (`NodeNext`, `strict`), Node.js.
- pnpm 12.21.0 (defined in `package.json` and `devEngines`).
- Apollo Server 5.5.2, GraphQL 16.
- Express 5 with `@as-integrations/express5`, `cors`, and `multer` for the
  standalone HTTP server and upload route.
- GraphQL Code Generator (`@graphql-codegen/cli` 8,
  `typescript`/`typescript-resolvers`) and `graphql-scalars` (`DateTime`).
- Prisma 8 (`prisma` 8.0.0-rc.43 + `@prisma/orm-postgres` 8.0.0-rc.28) with
  PostgreSQL. `prisma/schema.prisma` is the contract source; the emitted contract
  lives in `src/prisma/` and migrations in `migrations/`.
- `@tigrisdata/storage` 3.25.0 for image uploads to a Tigris bucket.
- Azure Functions 4 (`@azure/functions` 4.17.1) and
  `@as-integrations/azure-functions` 0.3.0.
- Vitest for tests, ESLint + typescript-eslint for lint.

## Commands

```bash
pnpm install          # installs dependencies (no postinstall; the contract is committed)
pnpm build            # tsc -> dist/ and copies the SDL into dist/src/server/graphql/
pnpm dev              # standalone Express + Apollo server (GraphQL and uploads)
pnpm start            # node dist/main.js
pnpm lint             # eslint .
pnpm typecheck        # tsc --noEmit
pnpm format           # prettier --write .
pnpm format:check     # prettier --check . (no escribe; lo usa la CI)
pnpm test             # vitest run
pnpm test:watch       # vitest
pnpm generate         # GraphQL Code Generator (src/generated/graphql.ts)
pnpm exec prisma contract emit            # emits src/prisma/contract.json + contract.d.ts
pnpm exec prisma migration plan --name X  # writes migrations/app/<timestamp>_X
pnpm exec prisma db migrate               # applies pending migrations
pnpm exec prisma db verify                # contract signature + schema check
pnpm tigris:public    # makes the Tigris bucket publicly readable
pnpm tigris:strip-metadata  # strips EXIF from already uploaded images (dry-run; add --apply)
pnpm azure:start      # func start (run `pnpm build` first)
pnpm azure:dev        # build + func start
```

`npx` fails with `EBADDEVENGINES` in this repo; use `pnpm exec prisma ...`.

## CI

`.github/workflows/ci.yml` is CI only (no deploy). It runs on every pull request
into `main` (`opened`, `synchronize`, `reopened`) and via `workflow_dispatch`:
job `quality` runs `pnpm install --frozen-lockfile`, `pnpm lint`,
`pnpm format:check`, `pnpm typecheck`, and `pnpm test`; job `build`
(`needs: quality`) runs
`pnpm build`, checks `dist/main.js`, `dist/src/server/functions/index.js`, and
`dist/src/server/graphql/schema.graphql`, and uploads `dist/` as an artifact.
It uses Node.js 24 and the pnpm version from `packageManager`
(`pnpm@12.21.0`), needs no secrets (tests set dummy env vars and mock Clerk,
Tigris, and Prisma), and cancels superseded runs per pull request. Keep it green:
the same commands run locally in "Verification before delivery".

## Architecture

- `src/helpers/logger.ts`: shared `logger` (`debug`/`info`/`warn`/`error`, with
  `log` as an alias for `info`) that reads the `ENVIRONMENT` environment variable:
  when it is `dev`, absolutely all logs are emitted; for any other value (e.g.
  `prod`), only the least sensitive logs are emitted. It writes through
  `console.log`/`console.error` with prefixes (`[http]`, `[graphql]`, `[upload]`,
  `[startup]`, `[functions]`).
- `main.ts`: bootstrap only. Loads `src/server/config.ts`, calls
  `createServerApp()` from `src/server/app.ts`, starts the HTTP listener, logs
  startup, and handles `SIGINT`/`SIGTERM`. Do not add application logic here.
- `src/server/app.ts`: creates the Express app, the HTTP server, and the Apollo
  Server (with `ApolloServerPluginDrainHttpServer`), then delegates HTTP wiring
  to `createHttpServer()` from `src/server/express/indexs.ts`.
- `src/server/express/indexs.ts`: `createHttpServer()` applies CORS, JSON body
  parsing (1 MB), request/error logging, `GET /health`,
  `POST /api/upload/:idPet/single`, `POST /api/upload/:idPet/multiple`,
  `POST /api/pets/lost`, and `expressMiddleware` with `{ db: prisma, auth }` on
  `/graphql`. `/graphql`, `/api/upload`, and `/api/pets` run the IP rate limiter
  and `clerkAuthMiddleware` before their handlers; the two upload/pet mounts also
  require the local user (`requireUserMiddleware`).
- `src/server/config.ts`: validates `PORT` and reports whether the `S3_*` upload
  settings and `CLERK_SECRET_KEY` are configured.
- `src/server/context.ts`: declares `MyContext = { db: Db; auth: AuthUser | null }`,
  where `Db` is `PostgresClient<Contract>` from
  `src/server/infrastructure/prisma.ts`.
- `src/server/auth/clerk.ts`: reads `Authorization: Bearer <token>`, verifies the
  Clerk session token with `@clerk/backend` `verifyToken`, and returns
  `AuthUser` (`userId` = Clerk `sub`, `sessionId`, verified claims) or `null`
  for anonymous requests. Throws `AuthenticationError` (HTTP 401) for invalid,
  expired, malformed, or unconfigured tokens. Never log the token or claims.
- `src/server/express/authMiddleware.ts`: verifies the token and stores the
  identity in `request.auth`. On `/graphql` (mounted path, `GET` and `POST`) an
  `AuthenticationError` is ignored: the request continues as anonymous so a
  stale token cannot block public queries or the Apollo Sandbox, and each
  resolver decides with `requireAuth`. Any other path (e.g. `/api/upload`)
  keeps the `401`.
- `src/server/auth/requireAuth.ts`: `requireAuth(context.auth)` for resolvers;
  throws `GraphQLError` with code `UNAUTHENTICATED` when there is no identity.
- `src/server/auth/clerkProfile.ts`: turns the verified identity into
  `{ email, firstName, lastName }`. Reads `email`/`first_name`/`last_name` from
  the token claims when the Clerk session token template includes them, and
  otherwise calls the Clerk Backend API (`users.getUser`) with
  `CLERK_SECRET_KEY`. Returns a `ClerkProfile`; never logs claims or the email.
- `src/server/auth/currentUser.ts`: `requireCurrentUser(context)` resolves the
  local `User` of the current request: it requires `context.auth`, resolves the
  Clerk profile and gets or creates the `user` row by its unique `email`.
  It is transport-agnostic (`{ db, auth }`) and used by the `createUser` and
  `createLostPet` mutations and by `requireUserMiddleware` on the upload route.
  It throws `GraphQLError` with `extensions.http.status`; Express translates it.
- `src/server/db/models.ts`: contract row types shared by the app and codegen:
  `User`, `PetLost`, `PetLostAnalysis`, `PhotoPetLost` (`Scalars<Model>`), plus
  the `With...`
  variants (`Shape<Model, { "+": relation }>`) returned by queries that use
  `.include(...)`.
- `src/server/express/services/userAccount.ts`: `findOrCreateUserFromProfile()`
  normalizes the email to lowercase and resolves the display name; it delegates
  the Prisma access to the repository.
- `src/server/express/repositories/prismaRepository.ts`: Prisma 8 data access
  (`PrismaRepository` class exported as the `prismaRepository` singleton). It
  imports the shared `prisma` client directly instead of receiving a `Db` by
  constructor. It exposes `findOrCreateUserByEmail`, `saveLostPetPhotos`,
  `fotosMasCercanas` and `findPetResumenByIds`.
  `findOrCreateUserByEmail` looks the row up by email and creates it only when
  missing, so an existing account is never modified (the stored name/lastName
  win over the token). It relies on the unique index `user_email_key`: when two
  calls insert at once, the loser receives SQLSTATE `23505` on that index and
  the repository returns the winning row instead of failing.
  `saveLostPetPhotos` and `fotosMasCercanas` write/read the pgvector `embedding`
  with `prisma.raw.sql` because the column is `Unsupported("vector(768)")` in
  the contract. All SQL/ORM queries for the search route live here.
- `src/server/express/authMiddleware.ts`: Express middleware that populates
  `request.auth` (declared in `src/server/express/express.d.ts`).
- `src/server/express/requireUserMiddleware.ts`: mounted on `/api/upload` after
  `clerkAuthMiddleware`. Calls `requireCurrentUser({ db: prisma, auth })`, so
  the upload route requires a token, provisions the local `user` and exposes it
  in `request.user`. It translates the `GraphQLError` statuses (401/422/500/502)
  into Express responses.
- `src/server/security/rateLimit.ts`: in-memory fixed-window rate limiter with a
  per-second burst window and a per-minute sustained window, plus helpers to read
  the client IP from proxy headers. Config comes from `RATE_LIMIT_*` env vars.
- `src/server/express/rateLimitMiddleware.ts`: applies the limiter per IP and
  returns `429` with `Retry-After`/`X-RateLimit-*` headers.
- `src/server/functions/requestGuard.ts`: Azure Functions equivalent of the
  Express rate-limit + auth middleware; `graphql` allows anonymous requests,
  `upload` requires a valid token.
- `src/server/functions/handler.ts`: shared Apollo Server with the Azure
  Functions integration (`startServerAndCreateHandler`). It resolves the SDL
  relative to its own module (`new URL("../graphql/schema.graphql",
import.meta.url)`) and supplies the context factory `{ db: prisma, auth }`,
  matching `src/server/app.ts`.
- `src/server/functions/index.ts`: Azure Functions entrypoint (`main` in
  `package.json`); it imports `graphql.ts`, `upload.ts`, `lostPet.ts`, and
  `petUpdate.ts` so all functions are registered.
- `src/server/functions/graphql.ts`: registers the HTTP function `graphql`
  (`GET/POST`, route `graphql`, `authLevel: "function"`), available at
  `/api/graphql`.
- `src/server/functions/upload.ts`: registers the HTTP functions `upload`
  (`POST`, route `upload/{idPet}/single`) and `uploadMultiple` (`POST`, route
  `upload/{idPet}/multiple`), both `authLevel: "function"`, available at
  `/api/upload/{idPet}/single` and `/api/upload/{idPet}/multiple`.
- `src/server/functions/lostPet.ts`: registers the HTTP function
  `createLostPet` (`POST`, route `pets/lost`, `authLevel: "function"`),
  available at `/api/pets/lost`.
- `src/server/functions/lostPetHandler.ts`: Azure Functions adapter for
  `POST /api/pets/lost`; parses `multipart/form-data`, authorizes the user with
  `authorizeUpload()` and delegates to `createLostPetWithPhotos()`, so it has the
  same transaction behavior as Express.
- `src/server/functions/petUpdate.ts`: registers the HTTP function
  `updatePetAppearance` (`PATCH`, route `pets/finishcreation/{idPet}`,
  `authLevel: "function"`), available at `/api/pets/finishcreation/{idPet}`.
- `src/server/functions/petUpdateHandler.ts`: Azure Functions adapter for
  `PATCH /api/pets/finishcreation/{idPet}`; parses the JSON body, authorizes the
  user with `authorizeUpload()` and delegates to `updatePetAppearance()`.
- `src/server/functions/uploadHandler.ts`: Azure Functions adapter for the single
  upload (`file` field). Requires auth, provisions `request.user` through
  `authorizeUpload()` (same contract as `requireUserMiddleware`) and delegates to
  `processImageUpload()`.
- `src/server/functions/uploadMultipleHandler.ts`: Azure Functions adapter for
  several photos of the same pet (`files` field, up to `MAX_FILES_MULTIPLE`).
  Shares `authorizeUpload()` with the single handler and delegates to
  `processImagesUpload()`.
- `src/server/express/uploads/imageMetadata.ts`: re-encodes images with `sharp`
  to strip EXIF/XMP/GPS metadata and apply the EXIF orientation before the
  upload is analyzed or stored. HEIC input is decoded with `heic-decode` and
  re-encoded as JPEG (`image/jpeg`, `.jpg`) because the prebuilt `sharp` binary
  cannot encode HEIC.
- `src/server/express/uploads/imageUpload.ts`: shared upload validation
  (JPEG/PNG/GIF/WebP/HEIC up to 15 MB, magic bytes), metadata stripping, Tigris
  upload, and the `PhotoPetLost` insert. `prepareImagesUpload()` does the
  validation, analysis and Tigris upload without touching the database and
  returns the photos ready to persist; `processImagesUpload()` reuses it and
  inserts each photo. Used by both the standalone route and the Azure Functions
  adapter.
- `src/server/express/uploads/uploadRouter.ts`: Express router for
  `POST /api/upload/:idPet/single` and `POST /api/upload/:idPet/multiple`, using
  `multer` memory storage and the shared upload processors. The owner is
  `request.user.id`, provisioned from the token.
- `src/server/express/uploads/middleware.ts`: shared `limitContentLength()` and
  the multer error translator used by both the upload and the lost-pet routers.
- `src/server/express/lostPets/lostPetRouter.ts`: Express router for
  `POST /api/pets/lost` (`multipart/form-data`: `name`, `description`,
  `contact`, `color`, `race`, `status` and 1..`MAX_FILES_MULTIPLE` files in
  `files`). The owner is `request.user.id`, never a client-supplied id.
- `src/server/express/pets/petRouter.ts`: Express router for
  `PATCH /api/pets/finishcreation/:idPet` (`application/json`), which updates
  `race` and `color` and marks `statusCreation` as `FINISH` on a pet owned by
  the token user (`400` invalid UUID/body, `403` not the owner, `404` not
  found). Delegates to `updatePetAppearance()`.
- `src/server/express/lostPets/createLostPetWithPhotos.ts`: orchestrates the
  combined creation as one operation: validates `pet`, calls
  `prepareImagesUpload()` (analysis + Tigris upload, no DB writes), then opens a
  single `db.transaction()` that inserts the `PetLost` row (with a pre-generated
  UUID so the Tigris keys already use the real pet id), its `PetLostAnalysis`
  row (1 to 1) and every `PhotoPetLost` row with its embedding. If the
  transaction fails it cleans up the uploaded Tigris objects; the response
  carries `rolledBack` (`true` when the transaction rolled back and storage was
  cleaned). Shared by Express and Azure.
- `src/server/express/services/petLost.ts`: `CreateLostPetSchema`,
  `UpdatePetAppearanceSchema`, `normalizePetFields()`,
  `validateCreatePetLostInput()`, `insertPetLost()`, `createPetLost()`, and
  `updatePetAppearance()`, shared by the `createLostPet` mutation,
  `POST /api/pets/lost`, and `PATCH /api/pets/finishcreation/:idPet`.
  `insertPetLost()` accepts a `DbExecutor` (`db` or a transaction `tx`) and an
  optional `petId`, so it can run inside the combined transaction.
- `src/server/express/services`: shared `PhotoPetLost` persistence
  (zod validation, optional pet-ownership check, `insertPhotoLostPet()` for a
  `db`/`tx` executor, Prisma insert). Used by the upload endpoint, the
  `createPhotoLostPet` mutation and the combined lost-pet transaction.
- `src/server/express/services/petLostAnalysis.ts`: `insertPetLostAnalysis()`
  persists the analysis result in `PetLostAnalysis` (`pet_lost_analysis`, 1 to 1
  with `PetLost` through the unique `pet_id`): `race1`..`race3` hold
  `analysis.razasProbables[0..2].raza` and `color` holds `analysis.color`
  (missing values become `null`). It takes a `DbExecutor` (`db`/`tx`) and is
  called only from the combined lost-pet transaction.
- `src/server/express/services/analisys.ts`: CLIP/DINOv2 image analysis
  (`analizarFoto`, `analizarFotos`) for animal type, breed, color and
  embeddings. Detection labels stay in English (`razas.ts`) and the response is
  translated with `nombreRazaEs()` (`razasEs.ts`); a breed added to
  `RAZAS_PERRO`/`RAZAS_GATO` must also be added to `NOMBRES_RAZA_ES`. Do not
  translate the CLIP prompt labels themselves: English prompts give better
  zero-shot accuracy.
- `src/server/graphql/loggingPlugin.ts`: Apollo plugin that logs operation start,
  duration, and error codes through the shared `logger` (`src/helpers/logger.ts`).
- `src/server/graphql/schema.graphql`: GraphQL SDL, the source of truth
  (includes `scalar DateTime`).
- `src/server/graphql/index.ts`: resolver map (`Query`, `Mutation`, `DateTime`)
  using generated `Resolvers` types and `DateTimeResolver`.
- `src/server/graphql/queries/PetQuery.ts` and
  `src/server/graphql/mutations/PetMutation.ts`: `PetLost` data-access logic
  typed with generated `QueryResolvers`/`MutationResolvers`. They read the
  Prisma client from the GraphQL context (`context.db.orm.public.PetLost`), not
  from an argument.
- `src/server/graphql/queries/UserQuery.ts` and
  `src/server/graphql/mutations/UserMutation.ts`: user data-access logic typed
  with generated resolver types and read from `context.db.orm.public.User`.
  Queries chain the Prisma 8 ORM (`include(...)`, `where(...)`, `orderBy(...)`,
  `first(...)`, `all()`); writes need a filter and a terminal.
- `codegen.yml`: GraphQL Code Generator config (schema path, `MyContext`,
  `PetLost` and `User` -> `src/server/db/models.ts` row types, `DateTime` ->
  `Date`).
- `src/generated/graphql.ts`: generated schema/resolver types (committed; do
  not edit).
- `src/prisma/contract.json` and `src/prisma/contract.d.ts`: Prisma 8 contract
  emitted from `prisma/schema.prisma` (committed; do not edit).
- `migrations/app/` and `migrations/snapshots/`: Prisma 8 migration packages
  and the contract snapshots they reference (committed). The database was
  baselined with `db sign` + `migration plan`; the old `prisma/migrations/`
  directory was retired.
- `src/server/infrastructure/tigris.ts`: `uploadImage()` and `deleteImage()`
  wrappers around `@tigrisdata/storage` `put()`/`remove()`; reads `S3_BUCKET`,
  `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_ENDPOINT` lazily, uploads
  public objects, and returns `{ key, url, size, mimetype }`.
- `prisma.config.ts`: Prisma 8 config (`prisma7Schema("prisma/schema.prisma")`,
  `output: "src/prisma"`, `db.connection`, `skills.agents`).
- `src/server/infrastructure/prisma.ts`: single Prisma 8 client
  (`postgres({ contract, url })` from `@prisma/orm-postgres/runtime`), `.env`
  loading via `dotenv/config`, an optional debug SQL logger middleware, and the
  exported `Db` type used by the context.
- `scripts/copy-sdl.mjs`: copies `schema.graphql` to
  `dist/src/server/graphql/schema.graphql` as part of `pnpm build`, so the
  compiled Azure handler can read it.
- `src/server/graphql/schema.ts`: legacy commented-out `typeDefs`; unused.

Standalone request flow: `main.ts` -> `createServerApp()` ->
`src/server/app.ts` middleware -> rate limit (IP) -> Clerk auth -> Apollo/resolvers
(`{ db, auth }`) -> PostgreSQL.

Azure request flow: HTTP `/api/graphql` -> `guardRequest` (rate limit + optional
Clerk auth) -> `graphqlHandler` -> Apollo Server -> resolvers (GraphQL context
`{ db, auth }`) -> `context.db.orm.public.PetLost` -> PostgreSQL.

Upload flow: HTTP `/api/upload/:idPet/single` or `/api/upload/:idPet/multiple`
(standalone Express: `requireUserMiddleware`; Azure: `authorizeUpload()`) -> rate
limit (IP) -> Clerk auth (required) -> provision the local `user` from the token
-> `idPet` UUID validation -> multipart validation ->
`src/server/express/uploads/imageUpload.ts` ->
`src/server/infrastructure/tigris.ts` -> `@tigrisdata/storage` `put()` ->
`uploads/<idUser>/<idPet>/<YYYY-MM-DD>_<uuid>.<ext>` in the Tigris bucket ->
`src/server/express/services` verifies the pet belongs to `idUser` and
inserts the `PhotoPetLost` row. If the insert fails, `deleteImage()` removes the
object. Both transports share the same validation, upload, and persistence code.

Combined lost-pet flow: `POST /api/pets/lost` (Express: `lostPetRouter`; Azure:
`lostPetHandler`) -> rate limit (IP) -> Clerk auth (required) -> provision the
local `user` -> multipart validation (1..`MAX_FILES_MULTIPLE` images) ->
`createLostPetWithPhotos()` -> validate the pet fields -> `prepareImagesUpload()`
validates/analyzes/uploads the photos to Tigris without writing to the database
-> one `db.transaction()` inserts the `PetLost` row for the token user, its
`PetLostAnalysis` row (3 probable breeds + color) and all `PhotoPetLost` rows
with their embeddings. If the transaction fails it cleans up the uploaded Tigris
objects and reports `rolledBack`. This avoids the orphaned pet you get when the
client calls `createLostPet` and the upload endpoint separately, and avoids any
partial pet-without-photos or pet-without-analysis state.

## Required conventions

- Use TypeScript in strict mode, with no implicit `any`.
- Relative imports must include the `.ts` extension
  (`allowImportingTsExtensions` + `rewriteRelativeImportExtensions`).
- Keep `main.ts` as bootstrap only: configuration in `src/server/config.ts`, the
  GraphQL context in `src/server/context.ts`, and Express/Apollo composition in
  `src/server/app.ts`.
- Keep queries and mutations separate. Access data through the GraphQL context
  (`context.db.orm.public.PetLost`, `context.db.orm.public.User`) instead of
  importing `prisma` directly.
- Authentication: `pets` and `pet` are public (no token). `users`, `user`, and
  every mutation require a verified Clerk token and call `requireAuth` before
  touching data. Uploads require a valid token too. Read the token only from
  `Authorization: Bearer <token>`; never accept it from the body or query string.
  On `/graphql` an invalid or expired token is treated as an anonymous request
  (resolvers still call `requireAuth`); `/api/upload` and `/api/pets` answer `401`.
- User provisioning always goes through `requireCurrentUser(context)` (or the
  Express `requireUserMiddleware` that wraps it), which delegates to
  `findOrCreateUserFromProfile()`. It is used by the `createUser` and
  `createLostPet` mutations and by `/api/upload` and `/api/pets/lost`; do not
  call `db.orm.public.User` from resolvers or handlers. `createLostPet`,
  `createLostPetWithPhotos`, and the upload routes derive the owner from the
  token, never from a client-supplied `userId`.
- Keep token verification in `src/server/auth/clerk.ts`; do not call
  `@clerk/backend` from resolvers or handlers. Profile lookups belong to
  `src/server/auth/clerkProfile.ts` (claims, then `users.getUser`). Never log
  tokens, claims, emails, or the Clerk secret key.
- Keep rate limiting in `src/server/security/rateLimit.ts` and apply it through
  `rateLimitMiddleware` (Express) or `guardRequest` (Azure). Do not add ad-hoc
  counters in handlers.
- Change the SDL in `src/server/graphql/schema.graphql` and run `pnpm generate`;
  resolver signatures come from `src/generated/graphql.ts`.
- Do not edit `src/generated/graphql.ts`, `src/prisma/contract.json`,
  `src/prisma/contract.d.ts`, the checked-in `migrations/` packages, or `dist/`.
  The contract is refreshed with `pnpm exec prisma contract emit`; migrations
  are written by the Prisma 8 CLI, never by hand.
- Uploads: keep uploads out-of-band from GraphQL (Azure Functions only parses
  JSON bodies), accept only images up to 15 MB, verify the content signature,
  generate UUID filenames, and never trust client filenames. Re-encode with
  `src/server/express/uploads/imageMetadata.ts` before analyzing and storing so
  EXIF/XMP/GPS metadata never reaches the bucket. The routes are
  `POST /api/upload/:idPet/single`, `POST /api/upload/:idPet/multiple`,
  `POST /api/pets/lost`, and `PATCH /api/pets/finishcreation/:idPet`; `idPet`
  must be a UUID and the owner always comes from the token.
- The combined creation route (`POST /api/pets/lost`) must go through
  `createLostPetWithPhotos()` in
  `src/server/express/lostPets/createLostPetWithPhotos.ts`: the `PetLost` row, its
  `PetLostAnalysis` row and every `PhotoPetLost` row must be inserted inside one
  `db.transaction()`, after the analysis/Tigris upload and before any response.
  If the transaction fails, delete the uploaded Tigris objects; do not
  reimplement this in a router or handler.
- The finish-creation route (`PATCH /api/pets/finishcreation/:idPet`) must go
  through `updatePetAppearance()` in `src/server/express/services/petLost.ts`. It
  writes `race` and `color`, marks `statusCreation` as `FINISH`, requires at
  least one of `race`/`color`, verifies existence (`404`) and ownership (`403`),
  and `""`/`null` clears a value. Keep both transports on that same function.
- Persist `PetLost` through `src/server/express/services/petLost.ts` (used by the
  `createLostPet` mutation, the combined endpoint, and the appearance route); do
  not duplicate the zod schema or the `petLost.create`/`update` call.
- Persist `PhotoPetLost` through `src/server/express/services`; do not
  duplicate the insert in the upload handler or the mutation. If the insert
  fails after a Tigris upload, delete the object with `deleteImage()`.
- Uploads go through `src/server/infrastructure/tigris.ts`; do not import `@tigrisdata/storage`
  directly from handlers or resolvers. Never hardcode bucket credentials.
- Keep upload validation in `src/server/express/uploads/imageUpload.ts`; both
  the Express router and the Azure Functions adapter must use it instead of
  duplicating rules.
- Logs go through the shared `logger` (`src/helpers/logger.ts`). The logger reads
  the `ENVIRONMENT` environment variable and decides how much output to emit:
  when it is `dev`, absolutely all logs are emitted (debug, info, warn, and
  error levels); when it is set to any other value (e.g. `prod`), only the least
  sensitive logs are emitted. It writes through `console.log`/`console.error` with
  prefixes (`[http]`, `[graphql]`, `[upload]`, `[startup]`, `[functions]`) so
  Azure Functions can forward them to Application Insights. Log request metadata,
  durations, and error codes/summaries, never credentials, file contents, or
  client filenames.
- Follow ESLint rules (`no-unused-vars` ignores arguments that start with `_`).

## Secrets and configuration

- `DATABASE_URL` is required. Use `.env` locally.
- `CLERK_SECRET_KEY` is required for authentication. It belongs only in the
  backend (`.env` / Azure Function App settings), never in the React Native app;
  the app uses the publishable key. `CLERK_AUTHORIZED_PARTIES` (optional,
  comma-separated) restricts which frontend origins may issue tokens.
- `RATE_LIMIT_ENABLED` (optional, default `true`), `RATE_LIMIT_GRAPHQL_PER_SECOND`
  (default `20`), `RATE_LIMIT_GRAPHQL_PER_MINUTE` (default `300`), and
  `RATE_LIMIT_UPLOAD_PER_MINUTE` (default `10`) tune the per-IP limits.
- `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` are required for
  uploads; `S3_ENDPOINT` defaults to `https://t3.storage.dev`.
- `APPLICATIONINSIGHTS_CONNECTION_STRING` is optional; when configured in
  Azure Functions the host sends console logs to Application Insights without
  an SDK.
- `ENVIRONMENT` (optional): controls log verbosity. Set it to `dev` to show
  absolutely all application logs; set it to any other value (e.g. `prod`) to show
  only the least sensitive logs.
- `.env` and `local.settings.json` are in `.gitignore`. Never commit
  credentials or connection strings.
- `local.settings.json` may contain a real `DATABASE_URL` and real `S3_*`
  credentials; do not display them or copy them into code or docs.

## Tests

- Vitest tests live in `tests/`.
- For data logic, call the resolver with a context `{ db, auth }` whose
  `db.orm.public.<Model>` collections are fakes built with
  `tests/helpers/fakeDb.ts` (`fakeCollection({ all, first, create, ... })`).
  Protected resolvers need an `auth` object; pass `auth: null` to assert
  `UNAUTHENTICATED`.
- For auth, mock `@clerk/backend` `verifyToken` and cover valid, expired,
  invalid, and missing-secret cases (see `tests/auth.test.ts`). Do not require a
  real Clerk key or network access.
- For the Clerk profile, mock `resolveClerkProfile` from
  `src/server/auth/clerkProfile.ts` (with `importOriginal`) when testing
  resolvers, and mock `createClerkClient`/`users.getUser` in
  `tests/clerkProfile.test.ts`. The `createUser` mutation needs a
  `db.orm.public.User` collection whose `first()` resolves `null` and whose
  `create()` resolves the row.
- For rate limiting, use `RateLimiter` directly with a fake clock (`now`) and
  call `resetRateLimiters()` between tests (see `tests/rateLimit.test.ts`).
- For the user repository, use a fake `db.orm.public.User` whose `first()`/`create()`
  can be sequenced, and reject `create()` with an error shaped like Prisma 8's
  `SqlQueryError` (`{ sqlState: "23505", constraint: "user_email_key" }`, also
  wrapped in a `cause`) to cover the concurrent-insert race (see
  `tests/prismaRepository.test.ts`). Prisma 8 does not use `P2002`.
- For the HTTP handler, build a `Request` and assert the response (see
  `tests/azure-function.test.ts`).
- For uploads, build a `FormData` request, set dummy `S3_*`, `DATABASE_URL`, and
  generous `RATE_LIMIT_*` env vars before importing the handler, and mock
  `@tigrisdata/storage` `put()`/`remove()`, `src/server/express/services`, and
  `resolveAuthFromHeader` (see `tests/upload.test.ts`). Do not require real
  credentials or a database.
- For `createPhotoLostPet` and the ownership check, call the service with fake
  `db.orm.public.PetLost` and `db.orm.public.PhotoPetLost` collections and a
  fake `transaction(fn)` that hands the callback a `tx` with the same shape (see
  `tests/photoPetLost.test.ts`).
- Test the standalone upload route by mounting
  `src/server/express/uploads/uploadRouter.ts` on a real Express app and
  listening on an ephemeral port; close all connections after the test.
- For `createLostPetWithPhotos`, mock `prepareImagesUpload` and `deleteImage` and
  pass a `db` whose `transaction(fn)` hands the callback a `tx` with fake
  `PetLost`/`PetLostAnalysis`/`PhotoPetLost` collections (keep `db.orm` and
  `tx.orm` separate to assert all inserts go through `tx`). Cover validation
  before upload, the single-transaction inserts (including `race1`..`race3` and
  `color`), and the failure path that deletes the uploaded storage keys (see
  `tests/lostPet.test.ts`). Test the Express route by mounting
  `src/server/express/lostPets/lostPetRouter.ts` with a fake user middleware (see
  `tests/lostPetRouter.test.ts`) and the Azure handler by building a `FormData`
  request (see `tests/lostPetAzure.test.ts`).
- For `PATCH /api/pets/finishcreation/:idPet`, test `updatePetAppearance()` with
  fake `db.orm.public.PetLost` collections (updates, `statusCreation: "FINISH"`,
  `null`/`""` clearing, 404, 403, invalid body) and the router with a fake user
  middleware (see `tests/petAppearance.test.ts` and `tests/petRouter.test.ts`).
- Run `pnpm test` before considering a change done.
- The handler test sets a dummy `DATABASE_URL` before importing the handler so
  the Prisma context can be constructed without a real database.

## Verification before delivery

```bash
pnpm lint
pnpm format:check
pnpm test
pnpm typecheck
```

Run `pnpm generate` as well when `src/server/graphql/schema.graphql` changes,
and `pnpm exec prisma db verify` after a migration.

## Code best practices

General Node.js and TypeScript practices (typing, async, errors, logging,
configuration, Prisma, GraphQL, security, and tests) live in
`.opencode/skill/node-typescript-best-practices/SKILL.md`. Read that file and
follow it. Keep the project rules in this document for commands, layout, and
delivery.

## Process best practices

- Commits: descriptive messages in the imperative mood, one coherent change
  per commit; do not include `dist/`, `node_modules/`, `.env`, or
  `local.settings.json`.
- Do not commit directly to `main`: create a branch per change and open a PR.
- Keep resolvers thin: data logic lives in `src/server/graphql/queries/` and
  `src/server/graphql/mutations/`.
- Test each new resolver by faking `context.db.orm.public.<Model>`, and cover
  the HTTP handler with a real GraphQL request.
- After changing the SDL, run `pnpm generate` and commit
  `src/generated/graphql.ts`.
- Migrations: after a model change run `pnpm exec prisma contract emit`, then
  `pnpm exec prisma migration plan --name <snake_slug>` and
  `pnpm exec prisma db migrate`; commit the emitted contract, the new
  `migrations/` package, and its snapshot. Do not edit migration packages that
  have already been applied (edit `migration.ts` and self-emit only while
  authoring a new one).
- Prisma queries: chain the ORM (`select`/`include` to avoid unnecessary
  fields); writes need a `where(...)` filter and a terminal. Use `db.raw.sql`
  only for what the ORM cannot express (pgvector here) and add indexes through
  a migration when appropriate.
- Errors: do not expose internal details or credentials in GraphQL responses
  or logs.
- Documentation: update `README.md` and `AGENTS.md` when the architecture,
  scripts, or data model change.
- Before considering a change done: `pnpm lint`, `pnpm test`, and
  `pnpm typecheck`.

## Known limitations

- Azure Functions loads `dist/`: run `pnpm build` before `func start` or
  deploying, otherwise the compiled handler and the copied SDL are missing or
  stale.
- `src/server/graphql/schema.ts` is a commented-out legacy file; do not add schema
  changes there.
- Uploads depend on Tigris availability and valid `S3_*` credentials; missing
  configuration or a storage error makes `POST /api/upload/:idPet/single` return `500`.
- Objects are uploaded with public access. If the bucket forbids public objects,
  change `src/server/infrastructure/tigris.ts` to private access and return signed URLs.
- The upload endpoint persists a `PhotoPetLost` row after the Tigris upload. If
  the insert fails, it calls `deleteImage()`; if that cleanup also fails, the
  orphan object is only logged.
- `POST /api/pets/lost` inserts `PetLost`, its `PetLostAnalysis` row and every
  `PhotoPetLost` row in one
  database transaction, but the Tigris uploads happen before it (they cannot
  join a DB transaction). If the DB transaction fails, the uploaded objects are
  deleted; if that cleanup also fails, the response reports `rolledBack: false`
  and the orphan objects are only logged, so they may need manual cleanup. No
  orphaned pet/rows can remain.
- The upload endpoint stores `key` and `url`; `embedding` remains unset until an
  embedding pipeline is added. Prisma 8 exposes the column as
  `Unsupported("vector(768)")`, so embeddings are written and compared only
  through `db.raw.sql`.
- Prisma 8 fills `@default(now())` in the database. The connection's
  `SHOW timezone` is `UTC`, so stored timestamps keep the same meaning as with
  Prisma 7; if a database runs with another time zone, new rows would store a
  different local time.
- Azure Functions only forwards `console.*` output to Application Insights when
  `APPLICATIONINSIGHTS_CONNECTION_STRING` is configured in the Function App.
- Azure Functions downloads the Core Tools binary on its first run; the first
  `func start` can take a while.
- The local `user` row is keyed by the Clerk email (`user_email_key` unique
  index). If a user changes their email in Clerk, a new local row is created; add
  a `clerkId` column mapped from `AuthUser.userId` to make ownership stable.
- Without custom Clerk session token claims, `resolveClerkProfile` makes one
  Backend API call per `createUser` invocation. Adding `email`, `first_name` and
  `last_name` to the session token template removes that call.

## Suggested workflow

1. Understand the change in `prisma/schema.prisma` and `src/server/graphql/`.
2. Update `src/server/graphql/schema.graphql`, then run `pnpm generate` and update the
   resolvers in `src/server/graphql/index.ts`, `queries/`, and `mutations/`.
3. If the data model changes, run `pnpm exec prisma contract emit`, then
   `pnpm exec prisma migration plan --name <snake_slug>` and
   `pnpm exec prisma db migrate`; verify with `pnpm exec prisma db verify`.
4. Add or update tests in `tests/` using a mocked `{ db, auth }` context built
   with `tests/helpers/fakeDb.ts`.
5. Run `pnpm lint`, `pnpm test`, and `pnpm typecheck`.
6. Do not commit unless explicitly asked.
