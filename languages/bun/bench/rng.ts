// xorshift32 with a fixed seed: every users-* service generates the same
// numbers, so their sort and search results can be compared.
export class Rng {
  private x = 2463534242;

  next(): number {
    let x = this.x;
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    this.x = x;
    return x;
  }

  // list returns n values in [0, 1000000).
  list(n: number): number[] {
    const a: number[] = [];
    for (let i = 0; i < n; i++) a.push(this.next() % 1000000);
    return a;
  }
}
