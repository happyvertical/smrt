// Register the built manifest before the setup operation loads its models.
import './__smrt-register__.js';

export type { ProductCodeGuard } from './lib/product-stock-corrections.js';
export {
  productStockActivationModelIds,
  productStockCorrectionOperations,
  productStockForms,
  productStockProtectedModelIds,
  productStockRecipeSurface,
  productStockSetupOperation,
  resolveStockProduct,
} from './lib/product-stock-setup.js';
