import { Router } from "express";
import {
  listProducts,
  createProduct,
  updateProduct,
  adjustStock,
  deleteProduct,
  getStockHistory,
} from "../controllers/productController.js";

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.get("/", wrap(listProducts));
router.get("/:id/stock-history", wrap(getStockHistory));
router.post("/", wrap(createProduct));
router.put("/:id", wrap(updateProduct));
router.patch("/:id/stock", wrap(adjustStock));
router.delete("/:id", wrap(deleteProduct));

export default router;
