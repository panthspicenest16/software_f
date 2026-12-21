const IST_OFFSET_MS = 330 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Round a finite number to 2 decimal places, avoiding -0 and IEEE-754 half-cent drift.
 */
export function round2(n) {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 100 + Math.sign(n) * 1e-9) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Format a Date (or timestamp/ISO string) as YYYY-MM-DD in IST (Asia/Kolkata, UTC+05:30).
 */
export function istDateStr(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const ist = new Date(safeDate.getTime() + IST_OFFSET_MS);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function isValidDateStr(str) {
  if (typeof str !== "string" || !DATE_RE.test(str.trim())) return false;
  const trimmed = str.trim();
  const d = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) === trimmed;
}

/**
 * Parse start/end YYYY-MM-DD strings into IST day-boundary Date objects.
 */
export function istDayRange(rawStart, rawEnd) {
  const today = istDateStr();
  let start = isValidDateStr(rawStart) ? rawStart.trim() : today;
  let end = isValidDateStr(rawEnd) ? rawEnd.trim() : start;
  if (start > end) [start, end] = [end, start];

  return {
    start,
    end,
    startDate: new Date(`${start}T00:00:00.000+05:30`),
    endDate: new Date(`${end}T23:59:59.999+05:30`),
  };
}

/**
 * Compute line-level amounts for a product and quantity.
 */
export function computeLineItem(prod, qty) {
  const sellPrice = round2(Number(prod.sellPrice) || 0);
  const costPrice = round2(Math.max(0, Number(prod.costPrice) || 0));
  const rawMrp = Number(prod.mrp) || 0;
  const itemMrp = rawMrp > sellPrice ? round2(rawMrp) : sellPrice;

  const lineTotal = round2(sellPrice * qty);
  const lineCost = round2(costPrice * qty);
  const mrpDiscount = round2((itemMrp - sellPrice) * qty);

  return {
    productId: prod._id,
    productName: prod.name,
    unit: prod.unit,
    qty,
    costPrice,
    mrp: itemMrp,
    sellPrice,
    lineTotal,
    lineCost,
    mrpDiscount,
  };
}

/**
 * Compute subtotal, clamped discount, net total, cost, and profit for a sale.
 */
export function calculateSaleTotals(resolvedItems, discountType = "flat", discountValue = 0) {
  let subtotal = 0;
  let totalCost = 0;
  let mrpDiscountTotal = 0;

  for (const item of resolvedItems) {
    subtotal = round2(subtotal + (Number(item.lineTotal) || 0));
    totalCost = round2(totalCost + (Number(item.lineCost) || 0));
    mrpDiscountTotal = round2(mrpDiscountTotal + (Number(item.mrpDiscount) || 0));
  }

  const dType = discountType === "percent" ? "percent" : "flat";
  const rawVal = Number(discountValue);
  let dVal = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;

  let discountAmount = 0;
  if (dType === "percent") {
    dVal = Math.min(dVal, 100);
    discountAmount = round2(subtotal * (dVal / 100));
  } else {
    dVal = Math.min(dVal, subtotal);
    discountAmount = round2(dVal);
  }

  const total = round2(Math.max(0, subtotal - discountAmount));
  const profit = round2(total - totalCost);

  return {
    subtotal,
    totalCost,
    mrpDiscountTotal,
    discountType: dType,
    discountValue: round2(dVal),
    discountAmount,
    total,
    profit,
  };
}

/**
 * Aggregate sales and expenses into report summary and IST daily breakdown.
 */
export function buildReportAggregation(sales, expenses) {
  const summary = {
    billCount: sales.length,
    grossSales: 0,
    totalDiscount: 0,
    totalMrpDiscount: 0,
    netSales: 0,
    totalCost: 0,
    salesProfit: 0,
    totalExpense: 0,
    totalProfit: 0,
    cashSales: 0,
    onlineSales: 0,
    cashBills: 0,
    onlineBills: 0,
  };

  const dailyMap = new Map();

  const ensureDay = (dayKey) => {
    if (!dailyMap.has(dayKey)) {
      dailyMap.set(dayKey, {
        day: dayKey,
        billCount: 0,
        cashSales: 0,
        onlineSales: 0,
        totalDiscount: 0,
        netSales: 0,
        totalCost: 0,
        salesProfit: 0,
        totalExpense: 0,
        totalProfit: 0,
      });
    }
    return dailyMap.get(dayKey);
  };

  for (const s of sales) {
    summary.grossSales = round2(summary.grossSales + (s.subtotal || 0));
    summary.totalDiscount = round2(summary.totalDiscount + (s.discountAmount || 0));
    summary.totalMrpDiscount = round2(summary.totalMrpDiscount + (s.mrpDiscountTotal || 0));
    summary.netSales = round2(summary.netSales + (s.total || 0));
    summary.totalCost = round2(summary.totalCost + (s.totalCost || 0));
    summary.salesProfit = round2(summary.salesProfit + (s.profit || 0));

    if (s.paymentMode === "cash") {
      summary.cashSales = round2(summary.cashSales + (s.total || 0));
      summary.cashBills += 1;
    } else {
      summary.onlineSales = round2(summary.onlineSales + (s.total || 0));
      summary.onlineBills += 1;
    }

    const d = ensureDay(istDateStr(new Date(s.createdAt)));
    d.billCount += 1;
    if (s.paymentMode === "cash") d.cashSales = round2(d.cashSales + (s.total || 0));
    else d.onlineSales = round2(d.onlineSales + (s.total || 0));
    d.totalDiscount = round2(d.totalDiscount + (s.discountAmount || 0));
    d.netSales = round2(d.netSales + (s.total || 0));
    d.totalCost = round2(d.totalCost + (s.totalCost || 0));
    d.salesProfit = round2(d.salesProfit + (s.profit || 0));
  }

  for (const exp of expenses) {
    const amount = Number(exp.amount) || 0;
    summary.totalExpense = round2(summary.totalExpense + amount);
    const d = ensureDay(exp.expenseDate);
    d.totalExpense = round2(d.totalExpense + amount);
  }

  summary.totalProfit = round2(summary.salesProfit - summary.totalExpense);

  const daily = Array.from(dailyMap.values())
    .map((d) => ({
      ...d,
      totalProfit: round2(d.salesProfit - d.totalExpense),
    }))
    .sort((a, b) => (a.day < b.day ? 1 : -1));

  return { summary, daily };
}
