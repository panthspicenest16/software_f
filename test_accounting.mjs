import assert from "node:assert/strict";
import {
  round2,
  istDateStr,
  isValidDateStr,
  istDayRange,
  computeLineItem,
  calculateSaleTotals,
  buildReportAggregation,
} from "./utils/accounting.js";
import { Product } from "./models/Product.js";
import { Sale } from "./models/Sale.js";
import { Expense } from "./models/Expense.js";
import { StockHistory } from "./models/StockHistory.js";
import { createSale, deleteSale } from "./controllers/saleController.js";
import { createExpense } from "./controllers/expenseController.js";

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

// 1. Rounding tests
assert.equal(round2(10.005), 10.01, "positive half-cent should round up");
assert.equal(round2(-10.005), -10.01, "negative half-cent should round away from zero");
assert.equal(round2(0.1 + 0.2), 0.3, "float addition drift should round cleanly");
assert.equal(round2(19.99 * 3), 59.97, "line multiplication should round cleanly");
assert.equal(Object.is(round2(-0), 0), true, "-0 should normalize to +0");
assert.equal(round2(NaN), 0, "NaN should normalize to 0");
assert.equal(round2(Infinity), 0, "Infinity should normalize to 0");

// 2. IST timezone & date range tests
assert.equal(istDateStr("2026-12-20T18:30:00.000Z"), "2026-12-21", "00:00 IST is next day vs UTC");
assert.equal(istDateStr("2026-12-20T18:29:59.999Z"), "2026-12-20", "23:59:59.999 IST is same day");
assert.equal(isValidDateStr("2026-12-21"), true);
assert.equal(isValidDateStr("2026-02-31"), false, "invalid calendar date rejected");
assert.equal(isValidDateStr("bad-date"), false);

const range = istDayRange("2026-12-21", "2026-12-20");
assert.equal(range.start, "2026-12-20", "start/end should swap when inverted");
assert.equal(range.end, "2026-12-21");
assert.equal(range.startDate.toISOString(), "2026-12-19T18:30:00.000Z");
assert.equal(range.endDate.toISOString(), "2026-12-21T18:29:59.999Z");

// 3. Line item & MRP discount tests
const lineA = computeLineItem(
  { _id: "p1", name: "Kurti", unit: "pcs", costPrice: 320.5, mrp: 699, sellPrice: 549.5 },
  2
);
assert.equal(lineA.lineTotal, 1099);
assert.equal(lineA.lineCost, 641);
assert.equal(lineA.mrpDiscount, 299);

const lineNoMrp = computeLineItem(
  { _id: "p2", name: "Dupatta", unit: "pcs", costPrice: 100, mrp: 150, sellPrice: 200 },
  3
);
assert.equal(lineNoMrp.mrp, 200, "MRP below sellPrice should clamp to sellPrice");
assert.equal(lineNoMrp.mrpDiscount, 0, "MRP discount must never be negative");

// 4. Sale totals & discount clamping tests
const flatOk = calculateSaleTotals([lineA, lineNoMrp], "flat", 99);
assert.equal(flatOk.subtotal, 1699);
assert.equal(flatOk.discountAmount, 99);
assert.equal(flatOk.total, 1600);
assert.equal(flatOk.totalCost, 941);
assert.equal(flatOk.profit, 659);
assert.equal(flatOk.mrpDiscountTotal, 299);

const flatClamped = calculateSaleTotals([lineNoMrp], "flat", 9999);
assert.equal(flatClamped.discountValue, 600, "flat discount should clamp to subtotal");
assert.equal(flatClamped.discountAmount, 600);
assert.equal(flatClamped.total, 0);
assert.equal(flatClamped.profit, -300, "loss sale should report negative profit");

const pctClamped = calculateSaleTotals([lineNoMrp], "percent", 150);
assert.equal(pctClamped.discountValue, 100, "percent discount should clamp to 100%");
assert.equal(pctClamped.discountAmount, 600);
assert.equal(pctClamped.total, 0);

const pctNeg = calculateSaleTotals([lineNoMrp], "percent", -25);
assert.equal(pctNeg.discountValue, 0);
assert.equal(pctNeg.discountAmount, 0);
assert.equal(pctNeg.total, 600);

const pctNaN = calculateSaleTotals([lineNoMrp], "percent", Infinity);
assert.equal(pctNaN.discountValue, 0);
assert.equal(pctNaN.total, 600);

// 5. Report aggregation & expense deduction tests
const report = buildReportAggregation(
  [
    {
      createdAt: "2026-12-20T19:00:00.000Z", // 00:30 IST on 2026-12-21
      paymentMode: "cash",
      subtotal: 1000,
      discountAmount: 100,
      mrpDiscountTotal: 50,
      total: 900,
      totalCost: 500,
      profit: 400,
    },
    {
      createdAt: "2026-12-21T10:00:00.000Z", // 15:30 IST on 2026-12-21
      paymentMode: "online",
      subtotal: 500,
      discountAmount: 0,
      mrpDiscountTotal: 0,
      total: 500,
      totalCost: 300,
      profit: 200,
    },
  ],
  [
    { expenseDate: "2026-12-21", amount: 150.25 },
    { expenseDate: "2026-12-20", amount: 200 },
  ]
);

assert.equal(report.summary.billCount, 2);
assert.equal(report.summary.grossSales, 1500);
assert.equal(report.summary.totalDiscount, 100);
assert.equal(report.summary.netSales, 1400);
assert.equal(report.summary.cashSales, 900);
assert.equal(report.summary.onlineSales, 500);
assert.equal(report.summary.salesProfit, 600);
assert.equal(report.summary.totalExpense, 350.25);
assert.equal(report.summary.totalProfit, 249.75);
assert.equal(report.daily.length, 2);
assert.equal(report.daily[0].day, "2026-12-21");
assert.equal(report.daily[0].billCount, 2);
assert.equal(report.daily[0].totalProfit, 449.75);
assert.equal(report.daily[1].day, "2026-12-20");
assert.equal(report.daily[1].totalProfit, -200);

// 6. Controller tests: stock deduction/rollback, concurrent deleteSale, and idempotent offline sync
const orig = {
  prodFindOneAndUpdate: Product.findOneAndUpdate,
  prodFindById: Product.findById,
  prodFindByIdAndUpdate: Product.findByIdAndUpdate,
  prodUpdateOne: Product.updateOne,
  saleFindOne: Sale.findOne,
  saleCreate: Sale.create,
  saleFindByIdAndDelete: Sale.findByIdAndDelete,
  expFindOne: Expense.findOne,
  expCreate: Expense.create,
  histCreate: StockHistory.create,
  histInsertMany: StockHistory.insertMany,
};

try {
  const id1 = "650000000000000000000001";
  const id2 = "650000000000000000000002";
  const saleId = "650000000000000000000099";
  const products = new Map([
    [id1, { _id: id1, name: "Item 1", unit: "pcs", costPrice: 50, mrp: 120, sellPrice: 100, stock: 5 }],
    [id2, { _id: id2, name: "Item 2", unit: "pcs", costPrice: 40, mrp: 80, sellPrice: 80, stock: 1 }],
  ]);
  const salesStore = [];
  const expenseStore = [];
  const historyStore = [];

  Product.findOneAndUpdate = async (query, update) => {
    const p = products.get(String(query._id));
    if (!p) return null;
    const minStock = query.stock?.$gte ?? 0;
    if (p.stock < minStock) return null;
    const snapshot = { ...p };
    p.stock += update.$inc.stock;
    return snapshot;
  };
  Product.findById = async (id) => products.get(String(id)) || null;
  Product.findByIdAndUpdate = async (id, update) => {
    const p = products.get(String(id));
    if (!p) return null;
    p.stock += update.$inc.stock;
    return { ...p };
  };
  Product.updateOne = async (query, update) => {
    const p = products.get(String(query._id));
    if (p) p.stock += update.$inc.stock;
    return { acknowledged: true };
  };
  StockHistory.create = async (doc) => {
    historyStore.push(doc);
    return doc;
  };
  StockHistory.insertMany = async (docs) => {
    historyStore.push(...docs);
    return docs;
  };

  Sale.findOne = (query) => {
    if (query?.clientId) {
      const found = salesStore.find((s) => s.clientId === query.clientId) || null;
      return { lean: async () => found };
    }
    const sorted = [...salesStore].sort((a, b) => b.billNo - a.billNo);
    return {
      sort: () => ({
        select: () => ({
          lean: async () => sorted[0] || null,
        }),
      }),
    };
  };
  Sale.create = async (doc) => {
    const created = { _id: saleId, ...doc };
    salesStore.push(created);
    return created;
  };
  Sale.findByIdAndDelete = async (id) => {
    const idx = salesStore.findIndex((s) => String(s._id) === String(id));
    if (idx === -1) return null;
    const [removed] = salesStore.splice(idx, 1);
    return removed;
  };

  Expense.findOne = (query) => ({
    lean: async () => expenseStore.find((e) => e.clientId === query.clientId) || null,
  });
  Expense.create = async (doc) => {
    const created = { _id: "650000000000000000000100", ...doc };
    expenseStore.push(created);
    return created;
  };

  // 6a. Rollback stock when second item has insufficient stock
  const failRes = mockRes();
  await createSale(
    {
      body: {
        paymentMode: "cash",
        items: [
          { productId: id1, qty: 2 },
          { productId: id2, qty: 5 },
        ],
      },
    },
    failRes
  );
  assert.equal(failRes.statusCode, 400);
  assert.equal(products.get(id1).stock, 5, "first item stock must roll back on failure");
  assert.equal(products.get(id2).stock, 1);

  // 6b. Offline sale with clientId + createdAt and idempotent retry
  const offlineCreatedAt = "2026-12-19T11:30:00.000Z";
  const saleRes1 = mockRes();
  await createSale(
    {
      body: {
        clientId: "offline-sale-1",
        createdAt: offlineCreatedAt,
        paymentMode: "online",
        items: [{ productId: id1, qty: 2 }],
        discountType: "flat",
        discountValue: 20,
      },
    },
    saleRes1
  );
  assert.equal(saleRes1.statusCode, 201);
  assert.equal(saleRes1.body.sale.billNo, 1);
  assert.equal(saleRes1.body.sale.total, 180);
  assert.equal(new Date(saleRes1.body.sale.createdAt).toISOString(), offlineCreatedAt);
  assert.equal(products.get(id1).stock, 3);

  const saleResRetry = mockRes();
  await createSale(
    {
      body: {
        clientId: "offline-sale-1",
        createdAt: offlineCreatedAt,
        paymentMode: "online",
        items: [{ productId: id1, qty: 2 }],
      },
    },
    saleResRetry
  );
  assert.equal(saleResRetry.statusCode, 200);
  assert.equal(saleResRetry.body.deduplicated, true);
  assert.equal(salesStore.length, 1, "retry must not create duplicate sale");
  assert.equal(products.get(id1).stock, 3, "retry must not deduct stock twice");

  // 6c. Concurrent deleteSale restores stock only once
  const del1 = mockRes();
  const del2 = mockRes();
  await Promise.all([
    deleteSale({ params: { id: saleId } }, del1),
    deleteSale({ params: { id: saleId } }, del2),
  ]);
  const statuses = [del1.statusCode, del2.statusCode].sort();
  assert.deepEqual(statuses, [200, 404], "only one concurrent delete should succeed");
  assert.equal(products.get(id1).stock, 5, "stock must be restored exactly once");
  assert.equal(historyStore.length, 2, "sale and deleteSale should each record 1 stock history entry");
  assert.equal(historyStore[0].reason, "Sale #1");
  assert.equal(historyStore[0].change, -2);
  assert.equal(historyStore[0].previousStock, 5);
  assert.equal(historyStore[0].newStock, 3);
  assert.equal(historyStore[1].reason, "Bill #1 Deleted");
  assert.equal(historyStore[1].change, 2);
  assert.equal(historyStore[1].previousStock, 3);
  assert.equal(historyStore[1].newStock, 5);

  // 6d. Offline expense with clientId + createdAt and idempotent retry
  const expRes1 = mockRes();
  await createExpense(
    {
      body: {
        clientId: "offline-exp-1",
        title: "Stall Tea",
        amount: 120.5,
        createdAt: "2026-12-20T19:00:00.000Z", // 00:30 IST on 2026-12-21
      },
    },
    expRes1
  );
  assert.equal(expRes1.statusCode, 201);
  assert.equal(expRes1.body.expense.expenseDate, "2026-12-21", "expenseDate derived in IST");

  const expResRetry = mockRes();
  await createExpense(
    {
      body: {
        clientId: "offline-exp-1",
        title: "Stall Tea",
        amount: 120.5,
      },
    },
    expResRetry
  );
  assert.equal(expResRetry.statusCode, 200);
  assert.equal(expResRetry.body.deduplicated, true);
  assert.equal(expenseStore.length, 1, "retry must not create duplicate expense");
} finally {
  Product.findOneAndUpdate = orig.prodFindOneAndUpdate;
  Product.findById = orig.prodFindById;
  Product.findByIdAndUpdate = orig.prodFindByIdAndUpdate;
  Product.updateOne = orig.prodUpdateOne;
  Sale.findOne = orig.saleFindOne;
  Sale.create = orig.saleCreate;
  Sale.findByIdAndDelete = orig.saleFindByIdAndDelete;
  Expense.findOne = orig.expFindOne;
  Expense.create = orig.expCreate;
  StockHistory.create = orig.histCreate;
  StockHistory.insertMany = orig.histInsertMany;
}

console.log("All backend accounting, timezone, stock, and offline-sync tests passed!");
