import { describe, expect, it } from "vitest";

process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/test";

const { graphqlHandler } = await import("../src/server/functions/handler.ts");

const context = {
  error: () => undefined,
  log: () => undefined,
} as never;

describe("Azure Functions GraphQL handler", () => {
  it("responds to a GraphQL query", async () => {
    const request = new Request("http://localhost/api/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "{ __typename }" }),
    });

    const response = await graphqlHandler(request as never, context);

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body as string)).toEqual({
      data: { __typename: "Query" },
    });
  });

  it("rejects protected queries without a token", async () => {
    const request = new Request("http://localhost/api/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "{ users { id } }" }),
    });

    const response = await graphqlHandler(request as never, context);
    const body = JSON.parse(response.body as string) as {
      errors: Array<{ extensions: { code: string } }>;
    };

    expect(body.errors[0]?.extensions.code).toBe("UNAUTHENTICATED");
  });
});
