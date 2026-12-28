// Register the built manifest before the setup operation loads its models.
import './__smrt-register__.js';

export type { ProductCodeGuard } from './lib/product-stock-corrections.js';
export {
  listStockProducts,
  productStockActivationModelIds,
  productStockCorrectionOperations,
  productStockForms,
  productStockProtectedModelIds,
  productStockRecipeSurface,
  productStockSetupOperation,
  resolveStockProduct,
  type StockProduct,
} from './lib/product-stock-setup.js';
