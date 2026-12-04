import { Router } from "express";
import { createSale, getReport, deleteSale } from "../controllers/saleController.js";

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.post("/", wrap(createSale));
router.get("/report", wrap(getReport));
router.delete("/:id", wrap(deleteSale));

export default router;
