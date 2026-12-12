import type { Mock } from "vitest";

export type FakeCall = { method: string; args: unknown[] };

export type FakeCollection = {
  readonly calls: FakeCall[];
  readonly [method: string]: unknown;
};

/**
 * Colección falsa del cliente ORM de Prisma 8.
 *
 * El ORM encadena métodos (`include(...).orderBy(...).all()`), así que cada
 * método desconocido devuelve la misma colección y queda registrado. Los
 * terminales (`all`, `first`, `create`, ...) se pasan como `vi.fn()` para
 * decidir qué devuelven.
 */
export function fakeCollection(terminals: Record<string, unknown> = {}): FakeCollection {
  const calls: FakeCall[] = [];
  const target: Record<string, unknown> = { ...terminals, calls };

  return new Proxy(target, {
    get(object, property, receiver) {
      if (typeof property !== "string" || property in object) {
        return Reflect.get(object, property, receiver);
      }

      return (...args: unknown[]) => {
        calls.push({ method: property, args });
        return receiver;
      };
    },
  }) as FakeCollection;
}

/** Devuelve las llamadas registradas a un método concreto. */
export function callsTo(collection: FakeCollection, method: string): FakeCall[] {
  return collection.calls.filter((call) => call.method === method);
}

/** `true` si la colección registró al menos una llamada al método. */
export function wasCalled(collection: FakeCollection, method: string): boolean {
  return callsTo(collection, method).length > 0;
}

/** Terminal `vi.fn()` tipado como mock para configurar y leer llamadas. */
export function mockOf(collection: FakeCollection, method: string): Mock {
  return collection[method] as Mock;
}
