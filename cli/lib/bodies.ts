// Request bodies the load tests send, the same for every language.

// parseBody is the /parse body: 1,000 items, about 106 KB of JSON.
export function parseBody(n = 1000): string {
  return JSON.stringify(
    Array.from({ length: n }, (_, i) => ({
      id: i,
      name: `user${i}`,
      email: `user${i}@example.com`,
      active: i % 2 === 0,
      score: i * 1.5,
      tags: ["a", "b", "c"],
    })),
  );
}

export const bodies = { parse: parseBody };
