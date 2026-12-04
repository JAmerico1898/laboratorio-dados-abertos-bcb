import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { filterOutliers, outlierBounds, type IndexRow } from "@/lib/indices";

const row = (CodInst: number, value: number): IndexRow => ({
  CodInst,
  NomeReduzido: `IF${CodInst}`,
  Segmento: "S1",
  value,
});

describe("3-sigma outlier filter", () => {
  test("empty list has no bounds and stays empty", () => {
    assert.equal(outlierBounds([]), null);
    assert.deepEqual(filterOutliers([]), []);
  });

  test("all-equal values: zero deviation keeps every row", () => {
    const rows = [row(1, 10), row(2, 10), row(3, 10)];
    assert.deepEqual(outlierBounds(rows), { lower: 10, upper: 10 });
    assert.deepEqual(filterOutliers(rows), rows);
  });

  test("one extreme value is dropped, the rest kept in order", () => {
    const normal = Array.from({ length: 20 }, (_, i) => row(i + 1, 14 + (i % 3)));
    const extreme = row(99, 365);
    const out = filterOutliers([...normal, extreme]);
    assert.deepEqual(out, normal);
  });

  test("bounds use population standard deviation", () => {
    const b = outlierBounds([row(1, 0), row(2, 2)])!;
    assert.equal(b.lower, 1 - 3);
    assert.equal(b.upper, 1 + 3);
  });
});
