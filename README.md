# backendmascotas

GraphQL API for pet management. It exposes queries and mutations for lost pets
and their owners over a PostgreSQL database through Apollo Server and Prisma
ORM, and it can run both as a standalone Express server and as an Azure
Function.
The GraphQL SDL is the source of truth and TypeScript resolver types are
generated with GraphQL Code Generator.

## Stack

| Area            | Technology                                                    |
| --------------- | ------------------------------------------------------------- |
| Language        | TypeScript (ESM, `NodeNext`, `strict`)                        |
| Runtime         | Node.js                                                       |
| API             | Apollo Server 5 + GraphQL 16                                  |
| HTTP server     | Express 5 + `@as-integrations/express5`                       |
| Upload parsing  | `multer` (memory storage)                                     |
| Schema / types  | GraphQL Code Generator (`typescript`, `typescript-resolvers`) |
| Scalars         | `graphql-scalars` (`DateTime`)                                |
| ORM / database  | Prisma 8 (`@prisma/orm-postgres` + emitted contract)          |
| Database        | PostgreSQL                                                    |
| Object storage  | Tigris (`@tigrisdata/storage`, S3-compatible)                 |
| Auth            | Clerk (`@clerk/backend` token verification)                   |
| Rate limiting   | In-memory fixed window (`src/server/security/rateLimit.ts`)   |
| Serverless      | Azure Functions 4 (`@azure/functions`)                        |
| Tests           | Vitest                                                        |
| Linter          | ESLint + typescript-eslint                                    |
| Package manager | pnpm 12.21.0                                                  |

## Project structure

```
backendmascotas/
├── main.ts                      # Bootstrap: config, listen, graceful shutdown
├── src/
│   ├── helpers/
│   │   ├── errors.ts            # AppError / ErrorResult / Errors / attempt / toErrorResult
│   │   └── logger.ts            # Gated logger (emits only when the `dev` env var is set)
│   ├── server/
│   │   ├── app.ts               # Express + Apollo composition (createServerApp)
│   │   ├── config.ts            # Server config validation (PORT, uploads, Clerk)
│   │   ├── context.ts           # GraphQL context type (MyContext)
│   │   ├── auth/
│   │   │   ├── clerk.ts         # Bearer token read + Clerk verification (AuthUser)
│   │   │   ├── clerkProfile.ts  # Verified identity -> email/first/last (claims or API)
│   │   │   └── requireAuth.ts   # Resolver guard (GraphQLError UNAUTHENTICATED)
│   │   ├── security/
│   │   │   └── rateLimit.ts     # Per-IP fixed-window limiter + config
│   │   ├── graphql/
│   │   │   ├── schema.graphql   # GraphQL SDL (source of truth, DateTime scalar)
│   │   │   ├── schema.ts        # Legacy commented-out typeDefs (unused)
│   │   │   ├── index.ts         # Resolver map + DateTimeResolver
│   │   │   ├── currentUser.ts   # context.auth -> local User (get or create by email)
│   │   │   ├── loggingPlugin.ts # Apollo plugin for shared logger / App Insights logs
│   │   │   ├── queries/PetQuery.ts  # getPets / getPet (db.orm.public.PetLost)
│   │   │   ├── queries/UserQuery.ts # getUsers / getUser (db.orm.public.User)
│   │   │   ├── mutations/PetMutation.ts  # createLostPet / createPhotoLostPet
│   │   │   └── mutations/UserMutation.ts # createUser (provisions user from token)
│   │   ├── infrastructure/
│   │   │   ├── prisma.ts        # Prisma 8 client (contract + lazy pg pool) and SQL log
│   │   │   └── tigris.ts        # Tigris upload/delete helpers (S3-compatible bucket)
│   │   ├── db/
│   │   │   └── models.ts        # Contract row types (User, PetLost, PhotoPetLost)
│   │   ├── express/
│   │   │   ├── indexs.ts        # createHttpServer: middleware, health, routes
│   │   │   ├── authMiddleware.ts    # Verifies the Bearer token per request
│   │   │   ├── requireUserMiddleware.ts # Requires token + provisions local User
│   │   │   ├── rateLimitMiddleware.ts # Applies the per-IP limiter
│   │   │   ├── express.d.ts     # Adds `auth` and `user` to Express.Request
│   │   │   ├── repositories/
│   │   │   │   └── prismaRepository.ts # Prisma data access (find-or-create user, photo insert)
│   │   │   ├── services/
│   │   │   │   ├── analisys.ts      # CLIP analysis: type, breed, color, embeddings
│   │   │   │   ├── razas.ts         # English CLIP labels for dog/cat breeds
│   │   │   │   ├── razasEs.ts       # English -> Spanish breed name map
│   │   │   │   ├── petLost.ts       # Shared lost-pet validation + creation
│   │   │   │   ├── photoPetLost.ts  # Shared photo persistence + ownership check
│   │   │   │   └── userAccount.ts   # Clerk profile -> local User (delegates to repository)
│   │   │   ├── lostPets/
│   │   │   │   ├── createLostPetWithPhotos.ts # Pet + photos in one transaction
│   │   │   │   └── lostPetRouter.ts # POST /api/pets/lost (pet + photos, atomic)
│   │   │   ├── pets/
│   │   │   │   └── petRouter.ts     # PATCH /api/pets/finishcreation/:idPet
│   │   │   └── uploads/
│   │   │       ├── imageMetadata.ts # sharp re-encode: strips EXIF/XMP/GPS
│   │   │       ├── imageUpload.ts   # Validation, Tigris upload, PhotoPetLost insert
│   │   │       ├── middleware.ts    # Content-length guard + multer error mapping
│   │   │       └── uploadRouter.ts  # Standalone POST /api/upload/:idPet/single|multiple
│   │   └── functions/
│   │       ├── index.ts         # Azure Functions entrypoint (registers the functions)
│   │       ├── handler.ts       # Loads the SDL and supplies the Prisma + auth context
│   │       ├── graphql.ts       # HTTP function definition "graphql"
│   │       ├── requestGuard.ts  # Azure rate limit + Clerk auth guard
│   │       ├── lostPet.ts       # HTTP function definition "createLostPet"
│   │       ├── lostPetHandler.ts # Azure HTTP adapter for POST /api/pets/lost
│   │       ├── petUpdate.ts     # HTTP function definition "updatePetAppearance"
│   │       ├── petUpdateHandler.ts # Azure HTTP adapter for PATCH /api/pets/finishcreation/{idPet}
│   │       ├── uploadHandler.ts # Azure HTTP adapter for the single upload
│   │       ├── uploadMultipleHandler.ts # Azure HTTP adapter for several photos
│   │       └── upload.ts        # HTTP function definitions "upload"/"uploadMultiple"
│   └── generated/
│       └── graphql.ts           # Schema/resolver types from codegen (committed)
├── src/prisma/
│   ├── contract.json            # Emitted Prisma 8 contract (committed)
│   └── contract.d.ts            # Contract types used by the client (committed)
├── migrations/
│   ├── app/                     # Prisma 8 migrations (baseline included)
│   └── snapshots/               # Contract snapshots referenced by migrations
├── prisma/
│   └── schema.prisma            # Data model (User, PetLost, PhotoPetLost)
├── scripts/
│   └── copy-sdl.mjs             # Copies schema.graphql into dist/ during build
├── tests/
│   ├── pet.test.ts              # Unit tests for PetLost queries/mutations
│   ├── user.test.ts             # Unit tests for user queries/mutations
│   ├── auth.test.ts             # Token parsing/verification tests
│   ├── authMiddleware.test.ts   # /graphql tolerates stale tokens, uploads 401
│   ├── requireUserMiddleware.test.ts # Token -> local User, GraphQLError mapping
│   ├── uploadRouter.test.ts     # Upload routes use request.user.id
│   ├── lostPet.test.ts          # Pet + photos creation and rollback
│   ├── lostPetRouter.test.ts    # POST /api/pets/lost route
│   ├── lostPetAzure.test.ts     # Azure adapter for POST /api/pets/lost
│   ├── petAppearance.test.ts    # PATCH race/color: ownership, 404/403, validation
│   ├── petRouter.test.ts        # PATCH /api/pets/finishcreation/:idPet route
│   ├── clerkProfile.test.ts     # Clerk profile from claims / Backend API
│   ├── rateLimit.test.ts        # Rate limiter tests
│   ├── photoPetLost.test.ts     # Unit tests for photo persistence/ownership
│   ├── userAccount.test.ts      # Local user provisioning keyed by email
│   ├── prismaRepository.test.ts # Concurrent email creation (SQLSTATE 23505) handling
│   ├── imageMetadata.test.ts    # EXIF/XMP stripping with sharp
│   ├── upload.test.ts           # Unit tests for the upload endpoint
│   └── azure-function.test.ts   # HTTP handler integration test
├── codegen.yml                  # GraphQL Code Generator configuration
├── host.json                    # Azure Functions configuration
├── local.settings.json          # Local Azure Functions settings (gitignored)
├── prisma.config.ts             # Prisma 8 config (contract, output, migrations, connection)
├── tsconfig.json
├── eslint.config.js
├── .prettierrc.json             # Prettier configuration
└── pnpm-workspace.yaml          # allowBuilds for dependency scripts
```

## Requirements

- Node.js (a version compatible with ESM and `@types/node` 26.x)
- pnpm 12.21.0 (`corepack` or `npm i -g pnpm@12.21.0`)
- PostgreSQL reachable through `DATABASE_URL`
- Tigris bucket credentials for the upload endpoint (`S3_*` variables)

## Installation

```bash
pnpm install
```

Prisma 8 has no `generate` step: the contract (`src/prisma/contract.json` and
`contract.d.ts`) is committed and the client is built from it at runtime. After
changing `prisma/schema.prisma`, re-emit the contract and plan/apply the
migration:

```bash
pnpm exec prisma contract emit
pnpm exec prisma migration plan --name <snake_slug>
pnpm exec prisma db migrate
```

The GraphQL resolver types (`src/generated/graphql.ts`) are committed, but they
must be regenerated after editing `src/server/graphql/schema.graphql`:

```bash
pnpm generate
```

## Code generation

| Source                              | Command                          | Output                     |
| ----------------------------------- | -------------------------------- | -------------------------- |
| `prisma/schema.prisma`              | `pnpm exec prisma contract emit` | `src/prisma/contract.*`    |
| `src/server/graphql/schema.graphql` | `pnpm generate`                  | `src/generated/graphql.ts` |

`codegen.yml` configures GraphQL Code Generator to:

- generate schema and resolver types with `typescript` and
  `typescript-resolvers`;
- use `MyContext` (from `src/server/context.ts`) as the resolver context type;
- map the GraphQL `PetLost` and `User` types to the contract row types exported
  from `src/server/db/models.ts`;
- map the `DateTime` scalar to JavaScript `Date`.

Do not edit files under `src/generated/` or `src/prisma/` by hand. The generated
GraphQL types are committed so a clean checkout can typecheck without running
codegen.

## Environment variables

Create a `.env` file at the repository root (it is not committed):

```env
DATABASE_URL=postgres://usuario:password@host:5432/mascotas?sslmode=require

# Clerk (backend only; never ship the secret key in the mobile app)
CLERK_SECRET_KEY=sk_test_tu-secret-key
# CLERK_AUTHORIZED_PARTIES=https://app.example.com,https://admin.example.com

S3_ENDPOINT=https://t3.storage.dev
S3_BUCKET=tu-bucket
S3_ACCESS_KEY_ID=tu-access-key
S3_SECRET_ACCESS_KEY=tu-secret-key

# Rate limits (per client IP)
RATE_LIMIT_ENABLED=true
RATE_LIMIT_GRAPHQL_PER_SECOND=20
RATE_LIMIT_GRAPHQL_PER_MINUTE=300
RATE_LIMIT_UPLOAD_PER_MINUTE=10

ENVIRONMENT=dev
```

- `src/server/infrastructure/prisma.ts` throws if `DATABASE_URL` is not set.
- `CLERK_SECRET_KEY` is required for authentication and is verified with
  `@clerk/backend`. Keep it on the backend only: the React Native app must use
  the Clerk **publishable** key, never the secret key.
- `CLERK_AUTHORIZED_PARTIES` (optional, comma-separated) restricts which frontend
  origins may issue session tokens. Set it to the origins of your apps.
- `RATE_LIMIT_ENABLED` (default `true`), `RATE_LIMIT_GRAPHQL_PER_SECOND`
  (default `20`), `RATE_LIMIT_GRAPHQL_PER_MINUTE` (default `300`), and
  `RATE_LIMIT_UPLOAD_PER_MINUTE` (default `10`) tune the per-IP limits. Set
  `RATE_LIMIT_ENABLED=false` only for local experiments.
- `prisma.config.ts` loads `.env` through `dotenv/config` and reads
  `DATABASE_URL` for the CLI and migrations.
- `src/server/infrastructure/tigris.ts` reads the `S3_*` variables lazily. `S3_ENDPOINT` defaults to
  `https://t3.storage.dev`; the bucket and credentials are required for the
  upload endpoint.
- `APPLICATIONINSIGHTS_CONNECTION_STRING` is optional. When set in Azure
  Functions, the host forwards `console.log`/`console.error` output to
  Application Insights; no SDK is required in this project.
- `ENVIRONMENT` (optional): controls log verbosity. Set it to `dev` to show
  absolutely all application logs; set it to any other value (e.g. `prod`) to show
  only the least sensitive logs.
- To run Azure Functions locally, `local.settings.json` must include the same
  variables inside `Values`. This file is in `.gitignore` because it can
  contain credentials.

## Scripts

| Script                            | Description                                                  |
| --------------------------------- | ------------------------------------------------------------ |
| `pnpm build`                      | Compiles TypeScript to `dist/` and copies the SDL            |
| `pnpm dev`                        | Standalone server with reload (`tsx watch main.ts`)          |
| `pnpm start`                      | Runs the compiled build (`node dist/main.js`)                |
| `pnpm start:ts`                   | Standalone server directly with `tsx`                        |
| `pnpm typecheck`                  | `tsc --noEmit`                                               |
| `pnpm lint`                       | `eslint .`                                                   |
| `pnpm format`                     | Formats the code with Prettier                               |
| `pnpm format:check`               | Checks formatting without writing (`prettier --check .`)     |
| `pnpm test`                       | Vitest, single run                                           |
| `pnpm test:watch`                 | Vitest in watch mode                                         |
| `pnpm generate`                   | Runs GraphQL Code Generator (`gql-gen --config codegen.yml`) |
| `pnpm exec prisma contract emit`  | Emits `src/prisma/contract.json` + `contract.d.ts`           |
| `pnpm exec prisma migration plan` | Writes a migration package under `migrations/app/`           |
| `pnpm exec prisma db migrate`     | Applies pending migrations to the database                   |
| `pnpm exec prisma db verify`      | Verifies the contract signature and live schema              |
| `pnpm azure:start`                | Starts Azure Functions Core Tools (`func start`)             |
| `pnpm azure:dev`                  | Builds and starts Azure Functions                            |

## Database

Current model in `prisma/schema.prisma`:

```prisma
model User {
  id       String     @id @default(uuid())
  name     String
  lastName String     @map("last_name")
  email    String     @unique
  pets     PetLost[]

  @@map("user")
}

enum PetStatus {
  LOST
  FOUND
}

enum PetLostCreationStatus {
  PENDING_CREATION
  FINISH
}

model PetLost {
  id             String                 @id @default(uuid())
  name           String
  description    String
  contact        String?
  color          String?
  race           String?
  state          PetStatus              @default(LOST)
  createdAt      DateTime               @default(now()) @map("created_at")
  photos         PhotoPetLost[]
  analysis       PetLostAnalysis?
  userId         String                 @map("user_id")
  user           User                   @relation(fields: [userId], references: [id])
  statusCreation PetLostCreationStatus  @default(PENDING_CREATION)
  latitude       Float
  longitude      Float

  @@map("pet_lost")
}

model PetLostAnalysis {
  id      String  @id @default(uuid())
  petId   String  @unique @map("pet_id")
  petLost PetLost @relation(fields: [petId], references: [id], onDelete: Cascade)
  race1   String?
  race2   String?
  race3   String?
  color   String?

  @@map("pet_lost_analysis")
}

model PhotoPetLost {
  id        String                      @id @default(uuid())
  petId     String                      @map("pet_id")
  petLost   PetLost                     @relation(fields: [petId], references: [id], onDelete: Cascade)
  url       String
  key       String
  embedding Unsupported("vector(768)")?

  @@map("photopet_lost")
}
```

- Provider: `postgresql`.
- `prisma/schema.prisma` is still the contract source: `prisma.config.ts` reads
  it with `prisma7Schema(...)` and `pnpm exec prisma contract emit` writes
  `src/prisma/contract.json` and `contract.d.ts` (both committed).
- Migrations live in `migrations/app/<timestamp>_<name>/` and the contract
  snapshots they reference live in `migrations/snapshots/`. The existing
  database was baselined once with `db sign` + `migration plan`; there is no
  `prisma/migrations/` directory any more.
- The runtime client is built in `src/server/infrastructure/prisma.ts` with
  `postgres({ contract, url })` from `@prisma/orm-postgres/runtime`.

Typical flow after a model change:

```bash
pnpm exec prisma contract emit                       # refresh src/prisma/contract.*
pnpm exec prisma migration plan --name <snake_slug>  # write migrations/app/...
pnpm exec prisma db migrate                          # apply it
pnpm exec prisma db verify                           # signature + schema check
```

For a development database whose history does not need to be kept, `pnpm exec
prisma db update` applies the diff without writing a migration.

## GraphQL API

The SDL lives in `src/server/graphql/schema.graphql`:

```graphql
scalar DateTime

type User {
  id: ID!
  name: String!
  lastName: String!
  email: String!
  pets: [PetLost!]!
}

type PetLost {
  id: ID!
  name: String!
  description: String!
  contact: String
  color: String
  race: String
  state: String!
  createdAt: DateTime!
  photos: [PhotoPetLost!]
  userId: String!
  user: User!
  statusCreation: PetLostCreationStatus!
  latitude: Float!
  longitude: Float!
}

type PhotoPetLost {
  id: ID!
  petId: String!
  petLost: PetLost!
  url: String!
  key: String!
}

enum PetStatus {
  LOST
  FOUND
}

enum PetLostCreationStatus {
  PENDING_CREATION
  FINISH
}

input CreateLostPetInput {
  name: String!
  description: String!
  contact: String
  color: String
  race: String
  status: PetStatus!
  latitude: Float!
  longitude: Float!
}

input CreatePhotoLostPetInput {
  key: String!
  url: String!
  petId: String!
}

type Query {
  pets: [PetLost!]!
  pet(id: ID!): PetLost
  users: [User!]!
  user(id: ID!): User
}

type Mutation {
  createLostPet(input: CreateLostPetInput!): PetLost!
  createPhotoLostPet(input: CreatePhotoLostPetInput!): PhotoPetLost
  createUser: User!
}
```

Examples:

```graphql
query {
  pets {
    id
    name
    state
    createdAt
    photos {
      url
    }
  }
}

query {
  pet(id: "<uuid>") {
    id
    name
    state
    photos {
      url
    }
  }
}

mutation {
  createLostPet(
    input: {
      name: "Michi"
      description: "Gato negro con collar rojo"
      contact: "+52..."
      color: "negro"
      race: "gato"
      status: LOST
      latitude: 10.5
      longitude: -66.9
    }
  ) {
    id
    name
    state
    user {
      id
      email
    }
  }
}

# Aprovisiona el usuario local desde el token. Devuelve el `id` que luego se
# usa como `userId` en createLostPet.
mutation {
  createUser {
    id
    name
    lastName
    email
  }
}
```

Notes:

- `DateTime` is implemented with `DateTimeResolver` from `graphql-scalars` and
  is serialized as an ISO-8601 string.
- Resolvers receive the GraphQL context `MyContext`
  (`{ db: PostgresClient<Contract>; auth: AuthUser | null }`, declared in
  `src/server/context.ts`) and query through `context.db.orm.public.PetLost` or
  `context.db.orm.public.User`. They do not import `prisma` directly. Both
  `src/server/app.ts` and the Azure Functions handler supply `{ db: prisma, auth }`.
- `pets` and `pet` are public. `users`, `user`, and every mutation require a
  verified Clerk token (see [Authentication](#authentication-clerk)).
- `createUser` is the only place that provisions local users: it resolves the
  Clerk profile from the token and creates the `user` row for that email if it
  does not exist yet, returning the row.
  An existing account is never modified: the stored name/lastName are kept even
  if the token sends different values. Creation is concurrency-safe:
  `findOrCreateUserByEmail` looks the row up by email first and, if two calls
  insert at once, the loser detects SQLSTATE `23505` on `user_email_key` and
  returns the winning row.
- `createLostPet` validates the input, maps `status` to `PetLost.state`, and
  associates the pet with the local user provisioned from the token (never a
  client-supplied `userId`).
- `getPets` sorts by `createdAt` descending and includes each pet's user.
- `getPet` validates `id` as a UUID and throws a `GraphQLError` with code
  `BAD_USER_INPUT` when it is not valid.
- `getUsers` sorts by name ascending and includes each user's pets; `getUser`
  looks users up by their UUID.
- `PetLost.state` is the `PetStatus` enum (`LOST`/`FOUND`) and defaults to
  `LOST`; `PetLost.userId` and `PetLost.user` are required.
- `PhotoPetLost` exposes `id`, `petId`, `petLost`, `url`, and `key`; the internal
  `embedding` (vector) column is not exposed in GraphQL.
- `createPhotoLostPet` shares its validation and persistence with the upload
  endpoint through `src/server/express/services`.
- Resolver signatures are typed from the generated `QueryResolvers` /
  `MutationResolvers`, so run `pnpm generate` after changing the SDL.

## Authentication (Clerk)

The API verifies Clerk session tokens from the `Authorization` header:

```http
Authorization: Bearer <clerk-session-token>
```

- `src/server/auth/clerk.ts` extracts the token and verifies it with
  `@clerk/backend` `verifyToken` (using `CLERK_SECRET_KEY`, and optionally
  `CLERK_AUTHORIZED_PARTIES`). The verified `sub` becomes `auth.userId`.
- Anonymous requests are allowed for `pets` and `pet`; they are rejected with
  GraphQL code `UNAUTHENTICATED` for `users`, `user`, and every mutation.
  `POST /api/upload/:idPet/single` and `/multiple` also require a valid token;
  the routes provision the local `user` and take the owner from it.
  `POST /api/pets/lost` (pet + photos in one request) and
  `PATCH /api/pets/finishcreation/:idPet` (breed + color, marks `FINISH`) also
  require a valid token.
- `/graphql` (both `GET` and `POST`) tolerates a malformed, expired, or invalid
  token: the request continues as anonymous and each resolver decides through
  `requireAuth`. That way a stale token saved by the client cannot block public
  queries or the Apollo Sandbox. `/api/upload` and `/api/pets` stay strict and
  reject with HTTP `401`.
- In the React Native app, obtain the token with Clerk (for example
  `const token = await getToken()` from `useAuth()`) and pass it in the Apollo
  `Authorization` header. The app must only use the Clerk **publishable** key;
  `CLERK_SECRET_KEY` stays in the backend.
- The Clerk `sub` (`user_...`) is not the same as the local `User.id` (a UUID).
  Adding a `clerkId` column and mapping it when creating users would make
  ownership stable across email changes; today the upload routes key on the
  local `user.id` provisioned from the token.
- `src/server/auth/clerkProfile.ts` turns the verified identity into
  `{ email, firstName, lastName }`. A Clerk session token only carries `sub`,
  `sid`, `azp`, `exp`, `iat`, `nbf` and `iss` by default, so the module reads
  `email` / `first_name` / `last_name` from the claims when the dashboard token
  template includes them, and otherwise falls back to the Clerk Backend API
  (`users.getUser`) with `CLERK_SECRET_KEY`. Add the custom session token claims
  to skip the extra network call.
- `src/server/auth/currentUser.ts` (`requireCurrentUser`) turns
  `context.auth` into a local `User`: it resolves the profile and gets or creates
  the `user` row by the unique `email`. Only the `createUser` mutation (and the
  upload/lost-pet routes through `requireUserMiddleware`) calls it, so user
  provisioning lives in a single place.

## Rate limiting

Every GraphQL and upload request is rate limited per client IP before the token
is verified, so a client cannot saturate Clerk verification or the database:

| Endpoint                           | Default burst | Default sustained | Env vars                                          |
| ---------------------------------- | ------------- | ----------------- | ------------------------------------------------- |
| `/graphql`                         | 20 req/s      | 300 req/min       | `RATE_LIMIT_GRAPHQL_PER_SECOND`, `..._PER_MINUTE` |
| `/api/upload/...`, `/api/pets/...` | —             | 10 req/min        | `RATE_LIMIT_UPLOAD_PER_MINUTE`                    |

Blocked requests return `429` with `Retry-After` and `X-RateLimit-*` headers.
Set `RATE_LIMIT_ENABLED=false` to disable the limiter locally. The limiter is an
in-memory fixed window (`src/server/security/rateLimit.ts`), so each process or
Azure Functions instance counts independently; for a strict global limit across
instances, put a shared store (Redis) or the platform's API Management in front.

## File uploads

Uploads are handled out-of-band from GraphQL, the approach Apollo recommends.
The Azure Functions integration only parses JSON bodies, so a GraphQL `Upload`
scalar would not reach the server; instead there is a dedicated HTTP endpoint
on both the standalone Express server and the Azure Functions host.

`POST /api/upload/:idPet/single` and `POST /api/upload/:idPet/multiple`
(`multipart/form-data`; `authLevel: "function"` in Azure):

- The `idPet` route parameter must be a valid UUID in both transports.
- Both routes require a valid Clerk token and provision the local `user` from it
  (`requireUserMiddleware` in Express, `authorizeUpload()` in Azure Functions).
  The owner is always `request.user.id`, never a client-supplied id.
- Field name: `file` for `/single`; `files` for `/multiple` (up to 6 images).
- Allowed image types: JPEG, PNG, GIF, WebP, and HEIC. The declared MIME type
  must match the file signature (magic bytes). HEIC is decoded and re-encoded as
  JPEG (`.jpg`, `image/jpeg`) because the prebuilt `sharp` binary cannot encode
  HEIC.
- Maximum size: 15 MB (`15 * 1024 * 1024`).
- Files are uploaded to the configured Tigris bucket with the key
  `uploads/<idUser>/<idPet>/<YYYY-MM-DD>_<uuid>.<ext>` using
  `@tigrisdata/storage`; the date comes before the generated id.
- After the upload, a `PhotoPetLost` row is created with the `key`, `url`, and
  `petId`. The service also verifies that the pet belongs to `idUser`: `404`
  when the pet does not exist and `400` when it belongs to another user.
- If the database insert fails, the uploaded object is deleted from Tigris
  before returning `500`, so no orphan objects are left behind.
- Before analyzing and storing, every image is re-encoded with `sharp` to strip
  EXIF/XMP/GPS metadata (and apply the EXIF orientation); HEIC images are decoded
  with `heic-decode` and stored as JPEG. Only the sanitized bytes are analyzed
  and uploaded.
- Objects are uploaded with public access and a one-day `Cache-Control`
  (`public, max-age=86400`); the response includes the public `url`. The bucket
  itself must be public too: run `pnpm tigris:public` (or set the bucket access
  to public in the Tigris console) so the stored URLs are readable without
  credentials.
- Photos uploaded before metadata stripping was added may still contain EXIF.
  Clean them in place with `pnpm tigris:strip-metadata` (dry-run) followed by
  `pnpm tigris:strip-metadata -- --apply`. Previously cached copies may keep
  serving the old bytes until their cache entry expires.
- Credentials come from `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
  `S3_SECRET_ACCESS_KEY`, and `S3_ENDPOINT` (see
  [Environment variables](#environment-variables)).
- Validation lives in `src/server/express/uploads/imageUpload.ts` and is shared
  by the standalone Express route (`uploadRouter.ts`) and the Azure Functions
  adapter. Persistence lives in `src/server/express/services` and is
  shared with the `createPhotoLostPet` mutation.

Standalone server:

```bash
curl -X POST "http://localhost:5000/api/upload/<pet-uuid>/single" \
  -H "Authorization: Bearer <clerk-token>" \
  -F "file=@mascota.png"
```

```bash
curl -X POST "http://localhost:5000/api/upload/<pet-uuid>/multiple" \
  -H "Authorization: Bearer <clerk-token>" \
  -F "files=@mascota-1.png" \
  -F "files=@mascota-2.png"
```

Azure Functions:

```bash
curl -X POST "http://localhost:7071/api/upload/<pet-uuid>/single?code=<function-key>" \
  -H "Authorization: Bearer <clerk-token>" \
  -F "file=@mascota.png"
```

```bash
curl -X POST "http://localhost:7071/api/upload/<pet-uuid>/multiple?code=<function-key>" \
  -H "Authorization: Bearer <clerk-token>" \
  -F "files=@mascota-1.png" \
  -F "files=@mascota-2.png"
```

Successful response (`201`):

```json
{
  "filename": "2026-11-26_259ee0dd-67ce-4750-a786-b22b5b5012c8.png",
  "key": "uploads/8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f/1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d/2026-11-26_259ee0dd-67ce-4750-a786-b22b5b5012c8.png",
  "url": "https://<bucket>.t3.storage.dev/uploads/8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f/1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d/2026-11-26_259ee0dd-67ce-4750-a786-b22b5b5012c8.png",
  "size": 1024,
  "mimetype": "image/png"
}
```

Invalid requests return `400` with `{ "error": "..." }` for a missing file,
non-image or spoofed content, or a file over 15 MB. Storage failures return
`500` with a generic message; the underlying error is logged server-side.

### Create a lost pet with its photos (no orphan pets)

Calling the `createLostPet` mutation and then the upload endpoint means two
independent requests: if the upload fails, the pet stays in the database without
photos. Use `POST /api/pets/lost` instead. It validates the pet, analyzes and
uploads the photos to Tigris, and then inserts the `PetLost` row, its
`PetLostAnalysis` row (1 to 1: the 3 most likely breeds and the color), and
every `PhotoPetLost` row (with its embedding) in a **single database
transaction**: no pet-without-photos or pet-without-analysis state can be
committed. If the transaction fails, the uploaded objects are removed from
Tigris.

`POST /api/pets/lost` (`multipart/form-data`; `authLevel: "function"` in Azure):

- Requires a valid Clerk token and provisions the local `user` from it. The
  owner is always the token user, never a client-supplied id.
- Text fields: `name`, `description`, `latitude` (-90..90), and `longitude`
  (-90..90) are required; `contact`, `color`, and `race` are optional (empty
  values are stored as `null`); `status` is `LOST` (default) or `FOUND`.
- Images: 1 to 6 files in the `files` field, with the same type/size/metadata
  rules as `POST /api/upload/:idPet/multiple`.
- On success it returns `201` with `{ pet, photos, skipped, analysis }`.
  `analysis.raza`, `analysis.razasProbables[].raza` and `porFoto[].razaTop` come
  in Spanish: CLIP classifies against the English labels in
  `src/server/express/services/razas.ts` (better zero-shot accuracy) and
  `src/server/express/services/razasEs.ts` maps them for the response. Add any
  new breed to both files; `nombreRazaEs()` falls back to the original label
  when a mapping is missing.
- The analysis is also persisted in `pet_lost_analysis` (table
  `PetLostAnalysis`, 1 to 1 with `PetLost` via the unique `pet_id`):
  `race1`/`race2`/`race3` hold `analysis.razasProbables[0..2].raza` and `color`
  holds `analysis.color`; missing values are stored as `null`. The insert
  (`insertPetLostAnalysis()` in
  `src/server/express/services/petLostAnalysis.ts`) runs inside the same
  transaction as the pet and its photos.
- If the analysis or the Tigris upload fails (before any database write), the
  response keeps the upload status (`422` when no photo looks like the pet, `500`
  on storage errors) and nothing is persisted. If the database transaction fails,
  the pet, analysis, and photo rows are rolled back, the uploaded objects are
  deleted, and
  the response returns `500` with `rolledBack: true`. If that cleanup also fails,
  it returns `rolledBack: false` and logs the failure for manual cleanup. Invalid
  input returns `400` with `validationErrors`.
- The pet is created with `statusCreation = PENDING_CREATION` (schema default)
  until `PATCH /api/pets/finishcreation/:idPet` marks it `FINISH`.

Standalone server:

```bash
curl -X POST "http://localhost:5000/api/pets/lost" \
  -H "Authorization: Bearer <clerk-token>" \
  -F "name=Michi" \
  -F "description=Gato negro con collar rojo" \
  -F "latitude=10.5" \
  -F "longitude=-66.9" \
  -F "status=LOST" \
  -F "files=@mascota-1.png" \
  -F "files=@mascota-2.png"
```

Azure Functions:

```bash
curl -X POST "http://localhost:7071/api/pets/lost?code=<function-key>" \
  -H "Authorization: Bearer <clerk-token>" \
  -F "name=Michi" \
  -F "description=Gato negro con collar rojo" \
  -F "latitude=10.5" \
  -F "longitude=-66.9" \
  -F "status=LOST" \
  -F "files=@mascota-1.png" \
  -F "files=@mascota-2.png"
```

The orchestration lives in
`src/server/express/lostPets/createLostPetWithPhotos.ts` and is shared by Express
(`lostPetRouter.ts`) and Azure Functions (`lostPetHandler.ts`).

### Finish creation: update breed and color

`PATCH /api/pets/finishcreation/:idPet` (`application/json`;
`authLevel: "function"` in Azure) updates `race` and `color` and marks
`statusCreation` as `FINISH` on a pet that belongs to the token user:

- `idPet` must be a valid UUID.
- Body: `{ "race"?: string | null, "color"?: string | null }`; at least one of
  the two is required. `null` or `""` clears the stored value.
- `404` if the pet does not exist, `403` if it belongs to another user, `400`
  for an invalid UUID/body, `401` without a valid token.
- On success it returns `200` with `{ pet }` (the updated row, including
  `statusCreation: "FINISH"`). The logic lives in
  `src/server/express/services/petLost.ts#updatePetAppearance` and is shared by
  Express and Azure Functions.

Standalone server:

```bash
curl -X PATCH "http://localhost:5000/api/pets/finishcreation/<pet-uuid>" \
  -H "Authorization: Bearer <clerk-token>" \
  -H "Content-Type: application/json" \
  -d '{"race":"Labrador retriever","color":"dorado / crema"}'
```

Azure Functions:

```bash
curl -X PATCH "http://localhost:7071/api/pets/finishcreation/<pet-uuid>?code=<function-key>" \
  -H "Authorization: Bearer <clerk-token>" \
  -H "Content-Type: application/json" \
  -d '{"race":"Labrador retriever","color":"dorado / crema"}'
```

Response:

```json
{
  "pet": {
    "id": "1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d",
    "race": "Labrador retriever",
    "color": "dorado / crema",
    "statusCreation": "FINISH"
  }
}
```

## Local run

Standalone server (default port 5000, `PORT` variable):

```bash
pnpm dev
```

Azure Functions (the host loads `dist/`, so build first):

```bash
pnpm build
pnpm azure:start

# or build and start in one step
pnpm azure:dev
```

The HTTP function `graphql` is exposed at `POST/GET /api/graphql` with
`authLevel: "function"`. Locally, the Functions host serves it at
`http://localhost:7071/api/graphql`. The upload functions are exposed at
`POST /api/upload/{idPet}/single` and `POST /api/upload/{idPet}/multiple`, the
combined creation function at `POST /api/pets/lost`, and the finish-creation
update at `PATCH /api/pets/finishcreation/{idPet}` (all with
`authLevel: "function"`). The build also copies
`src/server/graphql/schema.graphql` to
`dist/src/server/graphql/schema.graphql`, which is where the handler reads it
from.

The standalone server exposes GraphQL on any path (including `/graphql`), the
upload routes `POST /api/upload/:idPet/single` and `/multiple`,
`POST /api/pets/lost` (pet + photos in one transaction), and
`PATCH /api/pets/finishcreation/:idPet` (breed + color + `FINISH`). It also
exposes `GET /health` for readiness checks. `main.ts` only bootstraps the
process; `src/server/app.ts` composes Express, Apollo, middleware, and routes.

### Logs and Application Insights

All application logs go through the shared logger in
`src/helpers/logger.ts`. The logger reads the `ENVIRONMENT` environment variable
and decides how much output to emit:

- When `ENVIRONMENT=dev`, the logger emits **absolutely all** application logs
  (debug, info, warn, and error levels).
- When `ENVIRONMENT` is set to any other value (e.g. `ENVIRONMENT=prod`), the
  logger emits **only the least sensitive logs**.

The logger uses `console.log`/`console.error` with prefixes such as `[http]`,
`[graphql]`, `[upload]`, `[startup]`, and `[functions]`. In Azure Functions, set
`APPLICATIONINSIGHTS_CONNECTION_STRING` in the Function App settings and the
host will send those logs to Application Insights. No extra SDK or code is
required.

Logs include request method/path, operation names, durations, invocation IDs,
upload key/size/MIME type, and error summaries. They never include credentials
or file contents.

`azure-functions-core-tools` is a dev dependency: on its first run it downloads
the Core Tools binary, so the first `func start` can take several minutes.

## Tests

```bash
pnpm test
```

Tests live in `tests/`. `pet.test.ts` and `user.test.ts` cover the `PetLost` and
`User` queries and mutations with a mocked `{ db, auth }` context (including
`UNAUTHENTICATED` cases) using the chainable ORM fakes in
`tests/helpers/fakeDb.ts`, `auth.test.ts` covers token parsing and Clerk
verification with a mocked `verifyToken`, `rateLimit.test.ts` covers the fixed
window limiter, `upload.test.ts` covers image validation, storage, auth, and the
standalone Express route with a mocked `@tigrisdata/storage` client, and
`azure-function.test.ts` sends a real GraphQL request through the Functions
handler. `prismaRepository.test.ts` covers the concurrent email creation path
with an error shaped like Prisma 8's `SqlQueryError` (`sqlState: '23505'`), and
`petAppearance.test.ts`/`petRouter.test.ts` cover
`PATCH /api/pets/finishcreation/:idPet` (`statusCreation: "FINISH"`, `null`/`""`
clearing, 404/403, invalid body). `lostPet.test.ts` verifies that `PetLost`,
its `PetLostAnalysis` row (3 breeds + color), and its `PhotoPetLost` rows are
inserted in one transaction and that a failed transaction cleans up the uploaded
Tigris objects.

## Continuous integration (GitHub Actions)

`.github/workflows/ci.yml` runs CI only (no deploy) on every pull request into
`main` (`opened`, `synchronize`, `reopened`) and can be started manually with
`workflow_dispatch`:

1. **Lint, format, typecheck and tests**: `pnpm install --frozen-lockfile`,
   `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`.
2. **Build** (needs the previous job): `pnpm build`, a check that `dist/main.js`,
   `dist/src/server/functions/index.js`, and
   `dist/src/server/graphql/schema.graphql` exist, and upload of `dist/` as the
   `dist` artifact (7 days).

The workflow uses Node.js 24 and the pnpm version declared in
`packageManager` (`pnpm@12.21.0`), with the pnpm store cached by
`actions/setup-node`. It needs no secrets: the tests set their own dummy
`DATABASE_URL`/`CLERK_SECRET_KEY`/`S3_*` values and mock Clerk, Tigris, and
Prisma. Runs are grouped per pull request, so a new push cancels the previous
run.

## Deploying to Azure Functions

1. Build: `pnpm build`. This compiles to `dist/` and copies the SDL to
   `dist/src/server/graphql/schema.graphql`.
2. Set `DATABASE_URL`, `CLERK_SECRET_KEY`, the `S3_*` variables, and (optionally)
   `CLERK_AUTHORIZED_PARTIES`, `RATE_LIMIT_*`, and
   `APPLICATIONINSIGHTS_CONNECTION_STRING` in the Function App configuration.
   The handler creates the Prisma client and exposes it to resolvers through
   the GraphQL context; the upload endpoint uses Tigris.
3. `host.json` uses version 2.0; the Node runtime is set with
   `FUNCTIONS_WORKER_RUNTIME: "node"` in `local.settings.json` (local) or in
   the application settings (Azure).
4. The function entrypoint is `dist/src/server/functions/index.js`
   (`main` field in `package.json`). It imports and registers both the
   `graphql` and `upload` functions.
5. Make sure the deployment package includes the `dist/` output from the build
   (the Functions host loads the compiled handler and the copied SDL).

## Conventions and notes

- Relative imports use the `.ts` extension (required by TypeScript's
  `allowImportingTsExtensions` and `rewriteRelativeImportExtensions`).
- `src/generated/graphql.ts` is generated by `pnpm generate`: do not edit it.
- `src/prisma/contract.json` and `src/prisma/contract.d.ts` are generated by
  `pnpm exec prisma contract emit`: do not edit them, and commit them.
- `migrations/` is written by the Prisma 8 CLI (`migration plan` /
  `migration new`) and is committed. The old `prisma/migrations/` directory is
  retired; `_prisma_migrations` remains only as historical data in the database.
- `src/server/graphql/schema.ts` is a commented-out legacy `typeDefs` module; the SDL
  in `schema.graphql` is the source of truth.
- Data access goes through the GraphQL context (`context.db`), not through a
  direct `prisma` import inside resolvers.
- `dist/` and `node_modules/` are ignored.
- Code is compiled in `strict` mode with `noUnusedLocals` and
  `noUnusedParameters`.

## Known limitations

- Azure Functions loads the compiled output, so run `pnpm build` before
  `func start` or deploying; otherwise `dist/` and the copied SDL may be
  missing or stale.
- Uploads require network access to Tigris and valid `S3_*` credentials; a
  missing variable or storage error makes `POST /api/upload/:idPet/single`
  return `500`.
- Objects are uploaded as public by default. If the bucket policy forbids
  public access, adjust `src/server/infrastructure/tigris.ts` and serve private
  objects with signed URLs instead.
- The upload endpoint persists a `PhotoPetLost` row after the Tigris upload. If
  the database insert fails, it deletes the object from Tigris; if that cleanup
  also fails, the orphan object is logged but not retried automatically.
- `POST /api/pets/lost` inserts the pet and every `PhotoPetLost` row in one
  database transaction, but the Tigris uploads happen before it (object storage
  cannot join a database transaction). If the DB transaction fails, the uploaded
  objects are deleted; if that cleanup also fails, the response returns
  `rolledBack: false` and the orphan objects are only logged, so they may need
  manual cleanup.
- The upload endpoint stores `key` and `url`; the internal `embedding`
  (vector) column remains unset until an embedding pipeline is added.
- `azure-functions-core-tools` downloads the Core Tools binary on its first
  run; the first `func start` can take a while.
- The rate limiter is in-memory and per instance. Behind multiple instances or
  Azure Functions scale-out, use a shared store (for example Redis) or the
  platform's API Management for a global limit.
- Clerk `sub` (`user_...`) is not the local `User.id` UUID. Until a `clerkId`
  column is added, ownership is keyed on the local `user.id` provisioned from
  the token.
