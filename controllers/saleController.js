import { Product } from "../models/Product.js";
import { Sale } from "../models/Sale.js";
import { Expense } from "../models/Expense.js";

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function localDateStr(d = new Date()) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export async function createSale(req, res) {
  const { paymentMode, items = [], discountType = "flat", discountValue = 0 } = req.body;

  if (!["cash", "online"].includes(paymentMode)) {
    return res.status(400).json({ error: "paymentMode must be 'cash' or 'online'" });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Cart is empty" });
  }

  // Merge duplicate productIds
  const qtyMap = new Map();
  for (const item of items) {
    const pid = String(item.productId || "");
    const qty = Math.floor(Number(item.qty || 0));
    if (!pid || qty <= 0) {
      return res.status(400).json({ error: "Invalid product or quantity in cart" });
    }
    qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
  }

  // Atomically deduct stock for each item; rollback if any fails
  const deducted = [];
  const resolvedItems = [];
  let subtotal = 0;
  let totalCost = 0;
  let mrpDiscountTotal = 0;

  try {
    for (const [pid, qty] of qtyMap.entries()) {
      const prod = await Product.findOneAndUpdate(
        { _id: pid, stock: { $gte: qty } },
        { $inc: { stock: -qty } },
        { new: false }
      );
      if (!prod) {
        const current = await Product.findById(pid);
        const msg = current
          ? `Insufficient stock for '${current.name}' (available: ${current.stock})`
          : "One of the products was not found";
        throw Object.assign(new Error(msg), { statusCode: 400 });
      }
      deducted.push({ pid, qty });

      const lineTotal = round2(prod.sellPrice * qty);
      const lineCost = round2(prod.costPrice * qty);
      const itemMrp = prod.mrp && prod.mrp > prod.sellPrice ? prod.mrp : prod.sellPrice;
      const mrpDiscount = round2((itemMrp - prod.sellPrice) * qty);
      subtotal = round2(subtotal + lineTotal);
      totalCost = round2(totalCost + lineCost);
      mrpDiscountTotal = round2(mrpDiscountTotal + mrpDiscount);

      resolvedItems.push({
        productId: prod._id,
        productName: prod.name,
        unit: prod.unit,
        qty,
        costPrice: prod.costPrice,
        mrp: itemMrp,
        sellPrice: prod.sellPrice,
        lineTotal,
        lineCost,
        mrpDiscount,
      });
    }

    const dType = discountType === "percent" ? "percent" : "flat";
    let dVal = Math.max(0, Number(discountValue || 0));
    if (Number.isNaN(dVal)) dVal = 0;

    let discountAmount = 0;
    if (dType === "percent") {
      dVal = Math.min(dVal, 100);
      discountAmount = round2(subtotal * (dVal / 100));
    } else {
      discountAmount = round2(Math.min(dVal, subtotal));
    }

    const total = round2(Math.max(0, subtotal - discountAmount));
    const profit = round2(total - totalCost);

    const lastSale = await Sale.findOne().sort({ billNo: -1 }).select("billNo").lean();
    const billNo = (lastSale?.billNo || 0) + 1;

    const sale = await Sale.create({
      billNo,
      paymentMode,
      items: resolvedItems,
      subtotal,
      discountType: dType,
      discountValue: round2(dVal),
      discountAmount,
      mrpDiscountTotal,
      total,
      totalCost,
      profit,
    });

    res.status(201).json({ sale });
  } catch (err) {
    // Rollback stock deductions on failure
    for (const d of deducted) {
      await Product.updateOne({ _id: d.pid }, { $inc: { stock: d.qty } });
    }
    res.status(err.statusCode || 500).json({ error: err.message || "Failed to save sale" });
  }
}

export async function getReport(req, res) {
  const today = localDateStr();
  let start = (req.query.start || today).trim();
  let end = (req.query.end || start).trim();
  if (start > end) [start, end] = [end, start];

  const startDate = new Date(`${start}T00:00:00.000`);
  const endDate = new Date(`${end}T23:59:59.999`);

  const [sales, expenses] = await Promise.all([
    Sale.find({
      createdAt: { $gte: startDate, $lte: endDate },
    })
      .sort({ createdAt: -1 })
      .lean(),
    Expense.find({
      expenseDate: { $gte: start, $lte: end },
    })
      .sort({ expenseDate: -1, createdAt: -1 })
      .lean(),
  ]);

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
    summary.grossSales = round2(summary.grossSales + s.subtotal);
    summary.totalDiscount = round2(summary.totalDiscount + s.discountAmount);
    summary.totalMrpDiscount = round2(summary.totalMrpDiscount + (s.mrpDiscountTotal || 0));
    summary.netSales = round2(summary.netSales + s.total);
    summary.totalCost = round2(summary.totalCost + s.totalCost);
    summary.salesProfit = round2(summary.salesProfit + s.profit);

    if (s.paymentMode === "cash") {
      summary.cashSales = round2(summary.cashSales + s.total);
      summary.cashBills += 1;
    } else {
      summary.onlineSales = round2(summary.onlineSales + s.total);
      summary.onlineBills += 1;
    }

    const d = ensureDay(localDateStr(new Date(s.createdAt)));
    d.billCount += 1;
    if (s.paymentMode === "cash") d.cashSales = round2(d.cashSales + s.total);
    else d.onlineSales = round2(d.onlineSales + s.total);
    d.totalDiscount = round2(d.totalDiscount + s.discountAmount);
    d.netSales = round2(d.netSales + s.total);
    d.totalCost = round2(d.totalCost + s.totalCost);
    d.salesProfit = round2(d.salesProfit + s.profit);
  }

  for (const exp of expenses) {
    summary.totalExpense = round2(summary.totalExpense + exp.amount);
    const d = ensureDay(exp.expenseDate);
    d.totalExpense = round2(d.totalExpense + exp.amount);
  }

  summary.totalProfit = round2(summary.salesProfit - summary.totalExpense);

  const daily = Array.from(dailyMap.values())
    .map((d) => ({
      ...d,
      totalProfit: round2(d.salesProfit - d.totalExpense),
    }))
    .sort((a, b) => (a.day < b.day ? 1 : -1));

  res.json({ startDate: start, endDate: end, summary, daily, sales, expenses });
}

export async function deleteSale(req, res) {
  const sale = await Sale.findById(req.params.id);
  if (!sale) {
    return res.status(404).json({ error: "Sale not found" });
  }

  for (const item of sale.items) {
    if (item.productId) {
      await Product.updateOne({ _id: item.productId }, { $inc: { stock: item.qty } });
    }
  }

  await sale.deleteOne();
  res.json({ ok: true });
}
