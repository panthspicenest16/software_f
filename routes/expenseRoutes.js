import { Router } from "express";
import { listExpenses, createExpense, deleteExpense } from "../controllers/expenseController.js";

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.get("/", wrap(listExpenses));
router.post("/", wrap(createExpense));
router.delete("/:id", wrap(deleteExpense));

export default router;
